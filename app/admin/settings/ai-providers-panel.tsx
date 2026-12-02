"use client";

import { useState } from "react";
import { Check, CircleAlert, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AdminPanel, AdminPanelHeader, Mono } from "@/features/admin/components/admin-panel";
import { StatusBadge } from "@/features/admin/components/status-badge";
import { getError, useResource } from "@/lib/resource";
import type { AssistantModel } from "@/lib/platform/assistant/types";
import {
  createAssistantProvider,
  deleteAssistantProvider,
  getAssistantProviders,
  importDeploymentProvider,
  testAssistantProvider,
  updateAssistantProvider,
  type AssistantProviderSummary,
  type DeploymentProviderSummary,
} from "@/lib/admin/assistant-providers-client";

const fieldClass =
  "h-10 w-full rounded-md border border-[var(--projects-border)] bg-[var(--projects-control)] px-3 text-[13px] leading-4 text-[var(--projects-text)] outline-none transition-colors focus:border-[var(--projects-border-hover)]";
const labelClass = "mb-1.5 block text-[12px] font-medium text-[var(--projects-muted)]";
const primaryButtonClass =
  "inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--projects-accent-border)] bg-[var(--projects-accent-strong)] px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-[var(--projects-accent-hover)] disabled:opacity-50";
const secondaryButtonClass =
  "inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--projects-border)] bg-[var(--projects-control)] px-3.5 text-[12.5px] font-medium text-[var(--projects-text)] transition-colors hover:border-[var(--projects-border-hover)] disabled:opacity-50";

function Notice({ text, tone = "ok" }: { text: string; tone?: "ok" | "error" }) {
  if (!text) return null;
  return (
    <p
      role={tone === "error" ? "alert" : undefined}
      className={
        tone === "error"
          ? "flex items-start gap-1.5 text-[12px] leading-4 text-[var(--projects-danger)]"
          : "flex items-center gap-1.5 text-[12px] text-emerald-400"
      }
    >
      {tone === "error" ? (
        <CircleAlert size={13} strokeWidth={2} aria-hidden="true" />
      ) : (
        <Check size={13} aria-hidden="true" />
      )}
      {text}
    </p>
  );
}

function modelById(models: AssistantModel[], id: string): AssistantModel | undefined {
  const value = id.trim();
  return value ? models.find((model) => model.id === value) : undefined;
}

/** The facts that decide whether an image can be sent to this model. */
function ModelFacts({ model }: { model: AssistantModel }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--projects-muted)]">
      <StatusBadge
        tone={model.vision ? "success" : "neutral"}
        label={model.vision ? "Vision" : "Text only"}
      />
      <span>{Math.round(model.contextWindow / 1000)}k ctx</span>
      <span>{priceLabel(model)}</span>
      {model.chat === false ? (
        <span className="text-[var(--projects-danger)]">Cannot chat</span>
      ) : null}
      {model.tools === false ? <span>No tools</span> : null}
      {model.reasoning ? <span>Reasoning</span> : null}
    </div>
  );
}

/** The provider reports neither a price nor (often) a context window. */
function priceLabel(model: AssistantModel): string {
  return model.price
    ? `$${model.price.input} / $${model.price.output} per 1M`
    : "price not published";
}

/**
 * The test result, not just a model count: the admin needs to see whether the
 * model can read images before a chat turns an upload into a 422.
 */
function CatalogPreview({ models }: { models: AssistantModel[] }) {
  if (models.length === 0) return null;
  const chatModels = models.filter((model) => model.chat !== false);
  if (chatModels.length === 0) return null;
  return (
    <div className="rounded-lg border border-[var(--projects-border)] bg-[var(--projects-control)] px-3 py-2.5">
      <p className="mb-1.5 text-[12px] font-medium text-[var(--projects-muted)]">
        Provider catalog
      </p>
      <div className="space-y-1">
        {chatModels.slice(0, 6).map((model) => (
          <p key={model.id} className="text-[11.5px] text-[var(--projects-text)]">
            <Mono>{model.id}</Mono>
            <span className="ml-2 text-[var(--projects-muted)]">
              {Math.round(model.contextWindow / 1000)}k ctx · {priceLabel(model)} ·{" "}
              {model.vision ? "vision" : "no vision"}
              {model.tools === false ? " · no tools" : ""}
            </span>
          </p>
        ))}
        {chatModels.length > 6 ? (
          <p className="text-[11px] text-[var(--projects-muted)]">
            +{chatModels.length - 6} more chat models. Type a model id above to check its
            capabilities.
          </p>
        ) : null}
      </div>
      <p className="mt-1.5 text-[11px] text-[var(--projects-muted)]">
        Context and price come from the provider&apos;s catalog and the vendor list price. When the
        provider does not publish a context window, 128k is assumed.
      </p>
    </div>
  );
}

function ProviderCard({
  provider,
  onChanged,
}: {
  provider: AssistantProviderSummary;
  onChanged: () => void;
}) {
  const [label, setLabel] = useState(provider.label);
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl);
  const [defaultModel, setDefaultModel] = useState(provider.defaultModel ?? "");
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<AssistantModel[]>([]);
  const [busy, setBusy] = useState<"save" | "test" | "active" | "delete" | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const listId = `assistant-models-${provider.id}`;
  const selectedModel = modelById(models, defaultModel);
  const chatModels = models.filter((model) => model.chat !== false);

  async function test() {
    setBusy("test");
    setNotice("");
    setError("");
    try {
      const result = await testAssistantProvider({
        id: provider.id,
        baseUrl,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setModels(result.models);
      const offered = result.models.filter((model) => model.chat !== false);
      setNotice(
        result.models.length === 0
          ? "Connected, but the provider returned no models."
          : `Connected · ${offered.length} chat models`,
      );
      if (!defaultModel && offered[0]) setDefaultModel(offered[0].id);
    } catch (cause) {
      setError(getError(cause));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setNotice("");
    setError("");
    try {
      await updateAssistantProvider(provider.id, {
        label,
        baseUrl,
        defaultModel: defaultModel.trim() || null,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setApiKey("");
      setNotice("Saved");
      onChanged();
    } catch (cause) {
      setError(getError(cause));
    } finally {
      setBusy(null);
    }
  }

  async function activate() {
    setBusy("active");
    setNotice("");
    setError("");
    try {
      await updateAssistantProvider(provider.id, { active: true });
      setNotice("Active");
      onChanged();
    } catch (cause) {
      setError(getError(cause));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete the provider "${provider.label}"?`)) return;
    setBusy("delete");
    setNotice("");
    setError("");
    try {
      await deleteAssistantProvider(provider.id);
      onChanged();
    } catch (cause) {
      setError(getError(cause));
      setBusy(null);
    }
  }

  return (
    <AdminPanel>
      <AdminPanelHeader
        title={provider.label}
        subtitle={
          provider.active
            ? "Every chat uses this provider's model catalog."
            : "Stored but not used until you activate it."
        }
        right={
          <StatusBadge
            tone={provider.active ? "success" : "neutral"}
            label={provider.active ? "Active" : "Inactive"}
          />
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3.5">
          <label className="block">
            <span className={labelClass}>Name</span>
            <input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              className={fieldClass}
              placeholder="9router"
            />
          </label>

          <label className="block">
            <span className={labelClass}>Base URL</span>
            <input
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value);
                // A catalog belongs to the URL that produced it.
                setModels([]);
              }}
              className={fieldClass}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
            />
            <span className="mt-1 block text-[11px] text-[var(--projects-muted)]">
              OpenAI-compatible base URL. A normal public HTTPS URL is enough.
            </span>
          </label>

          <label className="block">
            <span className={labelClass}>API key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              className={fieldClass}
              placeholder={provider.hasKey ? `${provider.keyPreview} (stored)` : "sk-…"}
              autoComplete="off"
            />
            <span className="mt-1 block text-[11px] text-[var(--projects-muted)]">
              Leave empty to keep the stored key.
            </span>
          </label>
        </div>

        <div className="space-y-3.5">
          <label className="block">
            <span className={labelClass}>Default model for new chats</span>
            <input
              list={listId}
              value={defaultModel}
              onChange={(event) => setDefaultModel(event.target.value)}
              className={fieldClass}
              placeholder="provider/model"
              spellCheck={false}
            />
            <datalist id={listId}>
              {chatModels.map((model) => (
                <option key={model.id} value={model.id} />
              ))}
            </datalist>
            <span className="mt-1 block text-[11px] text-[var(--projects-muted)]">
              Test the connection to load the catalog and see whether the model reads images. Empty
              uses the first chat model.
            </span>
          </label>

          {selectedModel ? (
            <ModelFacts model={selectedModel} />
          ) : defaultModel.trim() && models.length > 0 ? (
            <p className="text-[11px] text-[var(--projects-danger)]">
              That model id is not in this provider&apos;s catalog.
            </p>
          ) : null}

          <CatalogPreview models={chatModels} />

          <div className="space-y-1">
            <Notice text={notice} />
            <Notice text={error} tone="error" />
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {!provider.active ? (
          <button
            type="button"
            onClick={() => void activate()}
            disabled={busy !== null}
            className={secondaryButtonClass}
          >
            {busy === "active" ? (
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            ) : null}
            Set active
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void test()}
          disabled={busy !== null}
          className={secondaryButtonClass}
        >
          {busy === "test" ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw size={14} aria-hidden="true" />
          )}
          Test connection
        </button>
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy !== null}
          className={secondaryButtonClass}
          aria-label={`Delete ${provider.label}`}
        >
          {busy === "delete" ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 size={14} aria-hidden="true" />
          )}
          Delete
        </button>
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy !== null}
          className={primaryButtonClass}
        >
          {busy === "save" ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : null}
          Save provider
        </button>
      </div>
    </AdminPanel>
  );
}

function AddProvider({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [models, setModels] = useState<AssistantModel[]>([]);
  const [busy, setBusy] = useState<"test" | "create" | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const listId = "assistant-models-new";
  const selectedModel = modelById(models, defaultModel);
  const chatModels = models.filter((model) => model.chat !== false);

  async function test() {
    setBusy("test");
    setNotice("");
    setError("");
    try {
      const result = await testAssistantProvider({
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setModels(result.models);
      const offered = result.models.filter((model) => model.chat !== false);
      if (!defaultModel.trim() && offered[0]) setDefaultModel(offered[0].id);
      setNotice(
        result.models.length === 0
          ? "Connected, but the provider returned no models."
          : `Connected · ${offered.length} chat models`,
      );
    } catch (cause) {
      setError(getError(cause));
    } finally {
      setBusy(null);
    }
  }

  async function create() {
    setBusy("create");
    setNotice("");
    setError("");
    try {
      await createAssistantProvider({
        label,
        baseUrl,
        defaultModel: defaultModel.trim() || null,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setLabel("");
      setBaseUrl("");
      setApiKey("");
      setDefaultModel("");
      setModels([]);
      setOpen(false);
      onAdded();
    } catch (cause) {
      setError(getError(cause));
    } finally {
      setBusy(null);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={secondaryButtonClass}>
        <Plus size={14} aria-hidden="true" />
        Add provider
      </button>
    );
  }

  return (
    <AdminPanel>
      <AdminPanelHeader
        title="Add provider"
        subtitle="Any OpenAI-compatible endpoint. The first provider becomes active automatically."
      />
      <div className="grid gap-3.5 lg:grid-cols-3">
        <label className="block">
          <span className={labelClass}>Name</span>
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            className={fieldClass}
            placeholder="9router"
          />
        </label>
        <label className="block">
          <span className={labelClass}>Base URL</span>
          <input
            value={baseUrl}
            onChange={(event) => {
              setBaseUrl(event.target.value);
              // A catalog belongs to the URL that produced it.
              setModels([]);
              setDefaultModel("");
              setNotice("");
            }}
            className={fieldClass}
            placeholder="https://api.example.com/v1"
            spellCheck={false}
          />
        </label>
        <label className="block">
          <span className={labelClass}>API key</span>
          <input
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            className={fieldClass}
            placeholder="sk-… (optional)"
            autoComplete="off"
          />
        </label>
      </div>

      <div className="mt-3.5">
        <label className="block">
          <span className={labelClass}>Default model for new chats</span>
          <input
            list={listId}
            value={defaultModel}
            onChange={(event) => setDefaultModel(event.target.value)}
            className={fieldClass}
            placeholder="provider/model"
            spellCheck={false}
          />
          <datalist id={listId}>
            {chatModels.map((model) => (
              <option key={model.id} value={model.id} />
            ))}
          </datalist>
          <span className="mt-1 block text-[11px] text-[var(--projects-muted)]">
            Test the connection first, then pick a model. Empty uses the first chat model.
          </span>
        </label>

        {selectedModel ? (
          <ModelFacts model={selectedModel} />
        ) : defaultModel.trim() && models.length > 0 ? (
          <p className="text-[11px] text-[var(--projects-danger)]">
            That model id is not in this provider&apos;s catalog.
          </p>
        ) : null}
      </div>

      <div className="mt-3">
        <CatalogPreview models={chatModels} />
      </div>

      <div className="mt-3 space-y-1">
        <Notice text={notice} />
        <Notice text={error} tone="error" />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => void test()}
          disabled={busy !== null || !baseUrl.trim()}
          className={secondaryButtonClass}
        >
          {busy === "test" ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw size={14} aria-hidden="true" />
          )}
          Test connection
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError("");
            setNotice("");
          }}
          disabled={busy !== null}
          className={secondaryButtonClass}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void create()}
          disabled={busy !== null || !label.trim() || !baseUrl.trim()}
          className={primaryButtonClass}
        >
          {busy === "create" ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : null}
          Add provider
        </button>
      </div>
    </AdminPanel>
  );
}

function DeploymentCard({
  deployment,
  onImported,
}: {
  deployment: DeploymentProviderSummary;
  onImported: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function importIt() {
    setBusy(true);
    setError("");
    try {
      await importDeploymentProvider();
      onImported();
    } catch (cause) {
      setError(getError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminPanel>
      <AdminPanelHeader
        title="Deployment defaults"
        subtitle="The assistant is using the provider configured by the deployment."
        right={<StatusBadge tone="info" label="Environment" />}
      />
      <dl className="grid gap-2 text-[12px] sm:grid-cols-2">
        <div>
          <dt className={labelClass}>Base URL</dt>
          <dd className="text-[var(--projects-text)]">
            <Mono>{deployment.baseUrl}</Mono>
          </dd>
        </div>
        <div>
          <dt className={labelClass}>API key</dt>
          <dd className="text-[var(--projects-text)]">
            {deployment.hasKey ? "Configured" : "Not configured"}
          </dd>
        </div>
        <div>
          <dt className={labelClass}>Default model</dt>
          <dd className="text-[var(--projects-text)]">
            <Mono>{deployment.defaultModel ?? "First offered model"}</Mono>
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-[12px] leading-5 text-[var(--projects-muted)]">
        Import the environment values once to manage and rotate them here. The key is copied
        server-side and sealed with the platform encryption key; it is never shown again.
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-3">
        <Notice text={error} tone="error" />
        <button
          type="button"
          onClick={() => void importIt()}
          disabled={busy || !deployment.hasKey}
          className={primaryButtonClass}
        >
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
          Import to database
        </button>
      </div>
    </AdminPanel>
  );
}

export function AiProvidersPanel() {
  const providers = useResource(getAssistantProviders, []);
  const data = providers.data;
  const refresh = providers.refresh;

  return (
    <div className="space-y-4">
      <AdminPanel>
        <AdminPanelHeader
          title="AI providers"
          subtitle="The model catalog, API key, and default model used by the Console Assistant."
        />
        <p className="text-[12px] leading-5 text-[var(--projects-muted)]">
          One provider is active at a time. Switching it changes the models offered in the chat
          picker immediately; no redeploy is needed. Keys are encrypted at rest and never returned
          by the API.
        </p>
      </AdminPanel>

      {providers.loading ? (
        <AdminPanel>
          <p className="flex items-center gap-2 text-[13px] text-[var(--projects-muted)]">
            <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading providers…
          </p>
        </AdminPanel>
      ) : providers.error ? (
        <AdminPanel>
          <p role="alert" className="text-[13px] text-[var(--projects-danger)]">
            {providers.error}
          </p>
        </AdminPanel>
      ) : (
        <>
          {data?.deployment ? (
            <DeploymentCard deployment={data.deployment} onImported={() => void refresh()} />
          ) : null}

          {(data?.providers ?? []).map((provider) => (
            <ProviderCard
              key={`${provider.id}-${provider.updatedAt}`}
              provider={provider}
              onChanged={() => void refresh()}
            />
          ))}

          <AddProvider onAdded={() => void refresh()} />
        </>
      )}
    </div>
  );
}
