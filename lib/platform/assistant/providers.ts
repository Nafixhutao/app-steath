import { ApiError } from "@/lib/platform/api-error";
import { assistantInternal } from "./bridge";

/**
 * Provider configuration for the Console Assistant. The Rust agent owns the row
 * and the sealed key; the Control Plane only forwards validated fields over the
 * signed internal boundary, so the model credential is written and decrypted in
 * the process that uses it. Only one row is active, so the model picker can
 * never mix two catalogs.
 */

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

export async function listAssistantProviders(): Promise<AssistantProviderSummary[]> {
  const data = await assistantInternal<{ providers: AssistantProviderSummary[] }>("list_providers");
  return data.providers;
}

/**
 * The provider a chat should use. A database row wins; otherwise the deployment
 * environment is the fallback, which keeps an existing install working until an
 * admin imports or adds a provider.
 */
export async function activeAssistantProvider(): Promise<AssistantProviderCredentials | null> {
  const row = await assistantInternal<AssistantProviderCredentials | null>("active_provider", {
    withKey: true,
  });
  if (row) return row;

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
  return assistantInternal<AssistantProviderCredentials | null>("stored_provider", {
    id,
    withKey: true,
  });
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
  const body: Record<string, unknown> = {};
  if (typeof input.id === "string" && input.id.trim()) body.id = input.id.trim();
  if (input.label !== undefined) body.label = input.label;
  if (input.baseUrl !== undefined) body.baseUrl = input.baseUrl;
  if (typeof input.apiKey === "string" && input.apiKey.trim()) body.apiKey = input.apiKey.trim();
  if (input.defaultModel !== undefined) body.defaultModel = input.defaultModel;
  if (input.active === true) body.active = true;

  return assistantInternal<AssistantProviderSummary>("save_provider", body);
}

/**
 * Deletes a provider. If it was active, the most recently edited remaining
 * provider takes over so the chat does not fall back to the deployment default
 * without the admin asking for it.
 */
export async function deleteAssistantProvider(id: string): Promise<void> {
  await assistantInternal<{ id: string }>("delete_provider", { id });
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

  return assistantInternal<AssistantProviderSummary>("import_provider", {
    label: deployment.label,
    baseUrl: deployment.baseUrl,
    apiKey: process.env.ADMIN_ASSISTANT_PROVIDER_API_KEY,
    defaultModel: deployment.defaultModel,
  });
}
