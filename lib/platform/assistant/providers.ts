import { pool, withTransaction, type Queryable } from "@/lib/platform/db";
import { ApiError } from "@/lib/platform/api-error";
import { decryptSecret, encryptSecret, MASKED_VALUE } from "@/lib/platform/secrets";
import {
  normalizeProviderBaseUrl,
  normalizeProviderLabel,
} from "@/lib/platform/assistant/provider-config";

/**
 * Provider configuration for the Console Assistant. The Control Plane owns the
 * row and the sealed key; the Rust agent is stateless and receives the resolved
 * credential with each run. Only one row is active so the model picker can never
 * mix two catalogs.
 */

type ProviderRow = {
  id: string;
  label: string;
  baseUrl: string;
  apiKeyEncrypted: string | null;
  defaultModel: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
};

const COLUMNS = `"id", "label", "baseUrl", "apiKeyEncrypted", "defaultModel", "active",
  "createdAt", "updatedAt"`;

export type AssistantProviderSummary = {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string | null;
  active: boolean;
  hasKey: boolean;
  keyPreview: string;
  updatedAt: string;
};

/** Decrypted credentials, used only inside the server. Never serialised as-is. */
export type AssistantProviderCredentials = {
  source: "database" | "environment";
  id: string | null;
  label: string;
  baseUrl: string;
  apiKey: string;
  defaultModel: string | null;
};

/** The deployment fallback shown in the Admin Console before the first import. */
export type DeploymentProviderSummary = {
  label: string;
  baseUrl: string;
  defaultModel: string | null;
  hasKey: boolean;
};

function toSummary(row: ProviderRow): AssistantProviderSummary {
  return {
    id: row.id,
    label: row.label,
    baseUrl: row.baseUrl,
    defaultModel: row.defaultModel,
    active: row.active,
    hasKey: Boolean(row.apiKeyEncrypted),
    keyPreview: row.apiKeyEncrypted ? MASKED_VALUE : "",
    updatedAt: row.updatedAt.toISOString(),
  };
}

function defaultModelOf(value: unknown): string | null {
  if (value === null) return null;
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  if (raw.length > 200) {
    throw new ApiError(400, "invalid_default_model", "The default model id is too long.");
  }
  return raw;
}

async function activeCount(client: Queryable): Promise<number> {
  const result = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM "assistant_provider" WHERE "active" = true`,
  );
  return result.rows[0]?.count ?? 0;
}

async function activate(client: Queryable, id: string): Promise<void> {
  // Clear the old row first: the partial unique index permits one `true` only.
  await client.query(
    `UPDATE "assistant_provider" SET "active" = false, "updatedAt" = now()
     WHERE "active" = true AND "id" <> $1`,
    [id],
  );
  await client.query(
    `UPDATE "assistant_provider" SET "active" = true, "updatedAt" = now() WHERE "id" = $1`,
    [id],
  );
}

export async function listAssistantProviders(): Promise<AssistantProviderSummary[]> {
  const result = await pool.query<ProviderRow>(
    `SELECT ${COLUMNS} FROM "assistant_provider" ORDER BY "active" DESC, "label"`,
  );
  return result.rows.map(toSummary);
}

/**
 * The provider a chat should use. A database row wins; otherwise the deployment
 * environment is the fallback, which keeps an existing install working until an
 * admin imports or adds a provider.
 */
export async function activeAssistantProvider(): Promise<AssistantProviderCredentials | null> {
  const result = await pool.query<ProviderRow>(
    `SELECT ${COLUMNS} FROM "assistant_provider" WHERE "active" = true LIMIT 1`,
  );
  const row = result.rows[0];

  if (row) {
    return {
      source: "database",
      id: row.id,
      label: row.label,
      baseUrl: row.baseUrl,
      // A broken key (for example after rotating ENV_ENCRYPTION_KEY) must fail
      // loudly instead of silently calling the provider without a credential.
      apiKey: row.apiKeyEncrypted ? decryptSecret(row.apiKeyEncrypted) : "",
      defaultModel: row.defaultModel,
    };
  }

  const deployment = deploymentProviderSummary();
  if (!deployment) return null;
  return {
    source: "environment",
    id: null,
    label: deployment.label,
    baseUrl: deployment.baseUrl,
    apiKey: process.env.ADMIN_ASSISTANT_PROVIDER_API_KEY?.trim() ?? "",
    defaultModel: deployment.defaultModel,
  };
}

/** Credentials for the Test button, which may target a not-yet-saved provider. */
export async function storedAssistantProvider(
  id: string,
): Promise<AssistantProviderCredentials | null> {
  const result = await pool.query<ProviderRow>(
    `SELECT ${COLUMNS} FROM "assistant_provider" WHERE "id" = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    source: "database",
    id: row.id,
    label: row.label,
    baseUrl: row.baseUrl,
    apiKey: row.apiKeyEncrypted ? decryptSecret(row.apiKeyEncrypted) : "",
    defaultModel: row.defaultModel,
  };
}

export function deploymentProviderSummary(): DeploymentProviderSummary | null {
  const baseUrl = process.env.ADMIN_ASSISTANT_PROVIDER_BASE_URL?.trim();
  if (!baseUrl) return null;
  return {
    label: "Deployment default",
    baseUrl: baseUrl.replace(/\/+$/, ""),
    defaultModel: process.env.ADMIN_ASSISTANT_MODEL?.trim() || null,
    hasKey: Boolean(process.env.ADMIN_ASSISTANT_PROVIDER_API_KEY?.trim()),
  };
}

/**
 * Creates or updates one provider. An empty API key keeps the stored value, so
 * the admin can change the model without retyping a secret. The first provider
 * becomes active automatically; later ones stay inactive until chosen.
 */
export async function saveAssistantProvider(input: {
  id?: unknown;
  label?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  defaultModel?: unknown;
  active?: unknown;
}): Promise<AssistantProviderSummary> {
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : null;
  const apiKey = typeof input.apiKey === "string" && input.apiKey.trim() ? input.apiKey.trim() : "";

  return withTransaction(async (client) => {
    let row: ProviderRow;
    let created = false;

    if (id) {
      const existing = await client.query<ProviderRow>(
        `SELECT ${COLUMNS} FROM "assistant_provider" WHERE "id" = $1 FOR UPDATE`,
        [id],
      );
      const current = existing.rows[0];
      if (!current) {
        throw new ApiError(404, "assistant_provider_not_found", "Unknown AI provider.");
      }

      const updated = await client.query<ProviderRow>(
        `UPDATE "assistant_provider"
         SET "label" = $2, "baseUrl" = $3, "defaultModel" = $4,
             "apiKeyEncrypted" = COALESCE($5, "apiKeyEncrypted"),
             "updatedAt" = now()
         WHERE "id" = $1
         RETURNING ${COLUMNS}`,
        [
          id,
          input.label === undefined ? current.label : normalizeProviderLabel(input.label),
          input.baseUrl === undefined ? current.baseUrl : normalizeProviderBaseUrl(input.baseUrl),
          input.defaultModel === undefined
            ? current.defaultModel
            : defaultModelOf(input.defaultModel),
          apiKey ? encryptSecret(apiKey) : null,
        ],
      );
      row = updated.rows[0];
    } else {
      const inserted = await client.query<ProviderRow>(
        `INSERT INTO "assistant_provider" ("label", "baseUrl", "apiKeyEncrypted", "defaultModel")
         VALUES ($1, $2, $3, $4)
         RETURNING ${COLUMNS}`,
        [
          normalizeProviderLabel(input.label),
          normalizeProviderBaseUrl(input.baseUrl),
          apiKey ? encryptSecret(apiKey) : null,
          input.defaultModel === undefined ? null : defaultModelOf(input.defaultModel),
        ],
      );
      row = inserted.rows[0];
      created = true;
    }

    if (input.active === true || (created && (await activeCount(client)) === 0)) {
      await activate(client, row.id);
      row.active = true;
    }

    return toSummary(row);
  });
}

/**
 * Deletes a provider. If it was active, the most recently edited remaining
 * provider takes over so the chat does not fall back to the deployment default
 * without the admin asking for it.
 */
export async function deleteAssistantProvider(id: string): Promise<void> {
  await withTransaction(async (client) => {
    const deleted = await client.query<{ active: boolean }>(
      `DELETE FROM "assistant_provider" WHERE "id" = $1 RETURNING "active"`,
      [id],
    );
    if (!deleted.rows[0]) {
      throw new ApiError(404, "assistant_provider_not_found", "Unknown AI provider.");
    }
    if (!deleted.rows[0].active) return;

    const next = await client.query<{ id: string }>(
      `SELECT "id" FROM "assistant_provider" ORDER BY "updatedAt" DESC LIMIT 1`,
    );
    if (next.rows[0]) await activate(client, next.rows[0].id);
  });
}

/**
 * Copies the deployment environment into the database exactly once, so the
 * admin can start managing an existing install without retyping the key.
 */
export async function importDeploymentProvider(): Promise<AssistantProviderSummary> {
  const deployment = deploymentProviderSummary();
  if (!deployment?.hasKey) {
    throw new ApiError(
      400,
      "assistant_provider_env_missing",
      "The deployment has no provider base URL and API key to import.",
    );
  }

  const existing = await pool.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM "assistant_provider"`,
  );
  if ((existing.rows[0]?.count ?? 0) > 0) {
    throw new ApiError(
      409,
      "assistant_provider_exists",
      "A provider already exists. Add another one manually.",
    );
  }

  return saveAssistantProvider({
    label: deployment.label,
    baseUrl: deployment.baseUrl,
    apiKey: process.env.ADMIN_ASSISTANT_PROVIDER_API_KEY,
    defaultModel: deployment.defaultModel,
    active: true,
  });
}
