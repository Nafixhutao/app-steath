import { Head } from '@inertiajs/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';
import { Button, ConfirmModal, Field, inputClass } from '../../components/ui';

interface ModelInfo {
    id: string;
    contextWindow: number;
    maxOutputTokens: number;
    tools: boolean;
    chat: boolean;
    vision: boolean;
    reasoning: boolean;
    canDisableThinking: boolean;
    thinkingLevels: string[];
}

interface Usage {
    day: string;
    requests: number;
    promptTokens: number;
    completionTokens: number;
    budgetTokens: number;
}

interface Status {
    enabled: boolean;
    models: ModelInfo[];
    defaultModel: string | null;
    usage: Usage | null;
    tools: string[];
}

interface Conversation {
    id: string;
    title: string;
    model: string | null;
    createdAt: string;
    updatedAt: string;
}

interface ToolOutput {
    ok?: boolean;
    text?: string;
    summary?: string;
    href?: string;
    truncated?: boolean;
    error?: string;
    ms?: number;
}

interface Part {
    type: string;
    text?: string;
    toolName?: string;
    toolCallId?: string;
    input?: unknown;
    output?: ToolOutput;
    state?: 'running' | 'done';
}

interface ChatMessage {
    id: string;
    role: 'user' | 'assistant';
    parts: Part[];
}

interface Provider {
    id: string;
    label: string;
    baseUrl: string;
    defaultModel: string | null;
    active: boolean;
    hasKey: boolean;
    keyPreview: string;
}

interface DeploymentProvider {
    label: string;
    baseUrl: string;
    defaultModel: string | null;
    hasKey: boolean;
}

type StreamEvent =
    | { type: 'step'; step: number }
    | { type: 'reasoning'; delta: string }
    | { type: 'text'; delta: string }
    | { type: 'tool_call'; id: string; name: string; input: unknown }
    | {
          type: 'tool_result';
          id: string;
          ok: boolean;
          ms: number;
          output: string;
          truncated: boolean;
          summary?: string;
          href?: string;
          error?: string;
      }
    | { type: 'compacted'; dropped: number; shrunk: number }
    | { type: 'context'; window: number; prompt: number; completion: number }
    | {
          type: 'done';
          reason: string;
          prompt: number;
          completion: number;
          steps: number;
          decode_ms: number;
          message_id: string;
      }
    | { type: 'error'; code: string; message: string };

function csrfToken(): string {
    const match = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
}

function requestHeaders(): Record<string, string> {
    return { Accept: 'application/json', 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrfToken() };
}

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const method = init.method ?? 'GET';
    const response = await fetch(path, {
        method,
        headers: method === 'GET' ? { Accept: 'application/json' } : requestHeaders(),
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });

    if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
            message?: string;
            error?: { message?: string };
        };
        throw new Error(payload.message ?? payload.error?.message ?? 'Permintaan gagal.');
    }

    return (await response.json()) as T;
}

function newId(): string {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
        return crypto.randomUUID();
    }
    return `m-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function messageText(message: ChatMessage): string {
    return message.parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text ?? '')
        .join('');
}

/** Reads the SSE body as it arrives, so text appears while the model types. */
async function streamChat(body: unknown, onEvent: (event: StreamEvent) => void): Promise<void> {
    const response = await fetch('/admin/ai-chat/chat', {
        method: 'POST',
        headers: requestHeaders(),
        body: JSON.stringify(body),
    });

    if (!response.ok || !response.body) {
        const payload = (await response.json().catch(() => ({}))) as {
            message?: string;
            error?: { message?: string };
        };
        throw new Error(payload.message ?? payload.error?.message ?? `Permintaan gagal (${response.status}).`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const drain = () => {
        let boundary = buffer.indexOf('\n\n');
        while (boundary >= 0) {
            const block = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const data = block
                .split('\n')
                .filter((line) => line.startsWith('data:'))
                .map((line) => line.slice(5).trimStart())
                .join('\n');
            if (data) {
                try {
                    onEvent(JSON.parse(data) as StreamEvent);
                } catch {
                    // A malformed frame is skipped; the stream continues.
                }
            }
            boundary = buffer.indexOf('\n\n');
        }
    };

    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        drain();
    }
    buffer += decoder.decode();
    drain();
}

function ContextMeter({ usage, model }: { usage: Usage | null; model: ModelInfo | null }) {
    if (!usage) {
        return null;
    }
    const spent = usage.promptTokens + usage.completionTokens;
    const percent = usage.budgetTokens > 0 ? Math.min(100, (spent / usage.budgetTokens) * 100) : 0;

    return (
        <div className="shrink-0 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line px-3 py-2">
            <div className="flex items-baseline justify-between text-[11px] text-kumo-subtle">
                <span>Budget hari ini</span>
                <span className="tabular-nums text-kumo-subtle">
                    {spent.toLocaleString('id-ID')} / {usage.budgetTokens.toLocaleString('id-ID')}
                </span>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-kumo-tint">
                <div
                    className={`h-full ${percent > 90 ? 'bg-kumo-danger' : 'bg-kumo-brand'}`}
                    style={{ width: `${percent}%` }}
                />
            </div>
            <p className="mt-1 text-[10.5px] text-kumo-subtle">
                {usage.requests.toLocaleString('id-ID')} permintaan
                {model ? ` · ${Math.round(model.contextWindow / 1000)}k context` : ''}
            </p>
        </div>
    );
}

function ToolPart({ part }: { part: Part }) {
    const [open, setOpen] = useState(false);
    const output = part.output;
    const failed = output?.ok === false;
    const running = part.state === 'running';

    return (
        <div className="rounded-md bg-kumo-elevated ring ring-kumo-hairline">
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
            >
                <span
                    className={`size-1.5 shrink-0 rounded-full ${
                        running
                            ? 'animate-pulse bg-kumo-warning motion-reduce:animate-none'
                            : failed
                              ? 'bg-kumo-danger'
                              : 'bg-kumo-success'
                    }`}
                />
                <span className="font-mono text-[11px] text-kumo-default">{part.toolName ?? part.type}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-kumo-subtle">
                    {running ? 'menjalankan…' : (output?.summary ?? output?.error ?? '')}
                </span>
                <span className="text-[10px] text-kumo-subtle">{open ? '−' : '+'}</span>
            </button>
            {open && (
                <div className="border-t border-kumo-hairline px-2.5 py-2">
                    {output?.href && (
                        <a href={output.href} className="mb-1.5 inline-block text-[11px] text-kumo-link no-underline">
                            Buka {output.href} →
                        </a>
                    )}
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-[11px] leading-relaxed text-kumo-subtle">
                        {output?.text ?? output?.error ?? JSON.stringify(part.input, null, 2)}
                    </pre>
                </div>
            )}
        </div>
    );
}

export default function AdminAiChat({ user, enabled }: { user: AdminUser; enabled: boolean }) {
    const [status, setStatus] = useState<Status | null>(null);
    const [conversations, setConversations] = useState<Conversation[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [model, setModel] = useState<string>('');
    const [prompt, setPrompt] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [providers, setProviders] = useState<Provider[]>([]);
    const [deployment, setDeployment] = useState<DeploymentProvider | null>(null);
    const [archiving, setArchiving] = useState<Conversation | null>(null);
    const [deletingProvider, setDeletingProvider] = useState<Provider | null>(null);
    const [providerBusy, setProviderBusy] = useState(false);
    const [form, setForm] = useState({ label: '', baseUrl: '', apiKey: '', defaultModel: '', active: false });

    const transcript = useRef<HTMLDivElement | null>(null);
    const loaded = useRef<string | null>(null);

    const refreshStatus = useCallback(async () => {
        const payload = await api<Status>('/admin/ai-chat/status');
        setStatus(payload);
        setModel((current) => current || payload.defaultModel || '');
    }, []);

    const refreshConversations = useCallback(async () => {
        const payload = await api<{ conversations: Conversation[] }>('/admin/ai-chat/conversations');
        setConversations(payload.conversations);
        setSelectedId((current) => current ?? payload.conversations[0]?.id ?? null);
    }, []);

    const refreshProviders = useCallback(async () => {
        const payload = await api<{ providers: Provider[]; deployment: DeploymentProvider | null }>(
            '/admin/ai-chat/providers',
        );
        setProviders(payload.providers);
        setDeployment(payload.deployment);
    }, []);

    useEffect(() => {
        if (!enabled) return;
        void refreshStatus().catch((cause: Error) => setError(cause.message));
        void refreshConversations().catch((cause: Error) => setError(cause.message));
        void refreshProviders().catch(() => setProviders([]));
    }, [enabled, refreshStatus, refreshConversations, refreshProviders]);

    const openConversation = useCallback(
        async (id: string) => {
            setError(null);
            setLoading(true);
            try {
                const detail = await api<Conversation & { messages: ChatMessage[] }>(
                    `/admin/ai-chat/conversations/${encodeURIComponent(id)}`,
                );
                loaded.current = id;
                setSelectedId(id);
                setMessages(detail.messages);
                setModel(detail.model ?? status?.defaultModel ?? '');
            } catch (cause) {
                setError((cause as Error).message);
            } finally {
                setLoading(false);
            }
        },
        [status?.defaultModel],
    );

    useEffect(() => {
        if (selectedId && loaded.current !== selectedId) {
            void openConversation(selectedId);
        }
    }, [selectedId, openConversation]);

    useEffect(() => {
        const node = transcript.current;
        if (node) node.scrollTop = node.scrollHeight;
    }, [messages]);

    const createConversation = async (): Promise<string> => {
        const created = await api<Conversation>('/admin/ai-chat/conversations', {
            method: 'POST',
            body: { model },
        });
        setConversations((current) => [created, ...current]);
        loaded.current = created.id;
        setSelectedId(created.id);
        setMessages([]);
        return created.id;
    };

    const archiveConversation = async (id: string) => {
        setError(null);
        try {
            await api(`/admin/ai-chat/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
            setConversations((current) => current.filter((item) => item.id !== id));
            if (selectedId === id) {
                loaded.current = null;
                setSelectedId(null);
                setMessages([]);
            }
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    const send = async () => {
        const text = prompt.trim();
        if (!text || busy) return;

        setError(null);
        setBusy(true);
        setPrompt('');

        const userMessage: ChatMessage = { id: newId(), role: 'user', parts: [{ type: 'text', text }] };
        const pending: ChatMessage = { id: newId(), role: 'assistant', parts: [] };
        const sent = [...messages, userMessage];

        try {
            const conversationId = selectedId ?? (await createConversation());
            setMessages([...sent, pending]);

            const patchAssistant = (update: (message: ChatMessage) => ChatMessage) => {
                setMessages((current) =>
                    current.map((message) => (message.id === pending.id ? update(message) : message)),
                );
            };

            await streamChat({ id: conversationId, messages: sent, model }, (event) => {
                switch (event.type) {
                    case 'text':
                        patchAssistant((message) => {
                            const parts = [...message.parts];
                            const last = parts[parts.length - 1];
                            if (last?.type === 'text') {
                                parts[parts.length - 1] = { ...last, text: `${last.text ?? ''}${event.delta}` };
                            } else {
                                parts.push({ type: 'text', text: event.delta });
                            }
                            return { ...message, parts };
                        });
                        break;
                    case 'tool_call':
                        patchAssistant((message) => ({
                            ...message,
                            parts: [
                                ...message.parts,
                                {
                                    type: `tool-${event.name}`,
                                    toolName: event.name,
                                    toolCallId: event.id,
                                    input: event.input,
                                    state: 'running',
                                },
                            ],
                        }));
                        break;
                    case 'tool_result':
                        patchAssistant((message) => ({
                            ...message,
                            parts: message.parts.map((part) =>
                                part.toolCallId === event.id
                                    ? {
                                          ...part,
                                          state: 'done',
                                          output: {
                                              ok: event.ok,
                                              text: event.output,
                                              summary: event.summary,
                                              href: event.href,
                                              truncated: event.truncated,
                                              error: event.error,
                                              ms: event.ms,
                                          },
                                      }
                                    : part,
                            ),
                        }));
                        break;
                    case 'done':
                        setMessages((current) =>
                            current.map((message) =>
                                message.id === pending.id ? { ...message, id: event.message_id } : message,
                            ),
                        );
                        break;
                    case 'error':
                        setError(event.message);
                        break;
                    default:
                        break;
                }
            });

            void refreshConversations().catch(() => undefined);
            void refreshStatus().catch(() => undefined);
        } catch (cause) {
            setError((cause as Error).message);
            setMessages(sent);
            setPrompt(text);
        } finally {
            setBusy(false);
        }
    };

    const saveProvider = async () => {
        setError(null);
        try {
            await api('/admin/ai-chat/providers', { method: 'POST', body: form });
            setForm({ label: '', baseUrl: '', apiKey: '', defaultModel: '', active: false });
            await refreshProviders();
            await refreshStatus();
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    const useProvider = async (id: string) => {
        setError(null);
        try {
            await api('/admin/ai-chat/providers', { method: 'POST', body: { id, active: true } });
            await refreshProviders();
            await refreshStatus();
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    const deleteProvider = async (id: string) => {
        setError(null);
        try {
            await api(`/admin/ai-chat/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
            await refreshProviders();
            await refreshStatus();
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    const confirmDeleteProvider = async () => {
        if (!deletingProvider) return;
        const id = deletingProvider.id;
        setProviderBusy(true);
        await deleteProvider(id);
        setProviderBusy(false);
        setDeletingProvider(null);
    };

    const testProvider = async (provider: Provider) => {
        setError(null);
        setNotice(null);
        try {
            const result = await api<{ ok: boolean; models?: number; message?: string }>(
                '/admin/ai-chat/providers/test',
                {
                    method: 'POST',
                    body: { id: provider.id },
                },
            );
            if (result.ok) {
                setNotice(`Provider OK, ${result.models ?? 0} model tersedia.`);
            } else {
                setError(result.message ?? 'Gagal.');
            }
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    const importDeployment = async () => {
        setError(null);
        try {
            await api('/admin/ai-chat/providers', { method: 'POST', body: { source: 'environment' } });
            await refreshProviders();
            await refreshStatus();
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    const selectedModel = status?.models.find((entry) => entry.id === model) ?? null;

    return (
        <>
            <Head title="Admin · AI Chat" />

            <AdminShell
                user={user}
                title="AI Chat"
                description="Tanya kondisi platform. Jawaban hanya dari tool baca-saja, bukan dari tebakan."
                actions={
                    <Button
                        variant="secondary"
                        type="button"
                        onClick={() => {
                            setSettingsOpen((value) => !value);
                            if (!settingsOpen) void refreshProviders().catch(() => undefined);
                        }}
                    >
                        Provider AI
                    </Button>
                }
            >
                {!enabled ? (
                    <div className="rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-5">
                        <p className="text-[13px] text-kumo-default">Console Assistant belum diaktifkan.</p>
                        <p className="mt-1 text-[12.5px] text-kumo-subtle">
                            Set <code className="text-kumo-default">ADMIN_ASSISTANT_ENABLED=true</code> pada deployment
                            ini.
                        </p>
                    </div>
                ) : (
                    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
                        <aside className="space-y-3">
                            <Button
                                variant="primary"
                                type="button"
                                className="w-full shrink-0"
                                onClick={() =>
                                    void createConversation().catch((cause: Error) => setError(cause.message))
                                }
                            >
                                Percakapan baru
                            </Button>

                            <ContextMeter usage={status?.usage ?? null} model={selectedModel} />

                            {loading && <p className="px-1 text-[11px] text-kumo-subtle">Memuat percakapan…</p>}

                            <div
                                tabIndex={0}
                                role="group"
                                aria-label="Daftar percakapan"
                                className="max-h-[280px] overflow-y-auto rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand/60 lg:max-h-[calc(100vh-16rem)]"
                            >
                                {conversations.length === 0 && (
                                    <p className="px-1 py-1.5 text-[11.5px] text-kumo-subtle">Belum ada percakapan.</p>
                                )}
                                {conversations.map((conversation) => (
                                    <div
                                        key={conversation.id}
                                        className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 ${
                                            conversation.id === selectedId ? 'bg-kumo-tint' : 'hover:bg-kumo-tint'
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => void openConversation(conversation.id)}
                                            className="min-w-0 flex-1 text-left"
                                        >
                                            <span className="block truncate text-[12px] text-kumo-default">
                                                {conversation.title}
                                            </span>
                                            <span className="text-[10px] text-kumo-subtle">
                                                {formatTime(conversation.updatedAt)}
                                            </span>
                                        </button>
                                        <button
                                            type="button"
                                            aria-label="Arsipkan percakapan"
                                            title="Arsipkan"
                                            onClick={() => setArchiving(conversation)}
                                            className="flex size-8 shrink-0 items-center justify-center rounded-md text-kumo-subtle transition hover:bg-kumo-danger-tint hover:text-kumo-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-danger"
                                        >
                                            <span aria-hidden="true">×</span>
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </aside>

                        <section className="flex min-h-[600px] flex-col rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-kumo-line px-4 py-2.5">
                                <label htmlFor="ai-chat-model" className="sr-only">
                                    Model
                                </label>
                                <select
                                    id="ai-chat-model"
                                    value={model}
                                    onChange={(event) => setModel(event.target.value)}
                                    className={`${inputClass} max-w-[280px]`}
                                >
                                    {status?.models.length === 0 && <option value="">Belum ada model</option>}
                                    {status?.models.map((entry) => (
                                        <option key={entry.id} value={entry.id}>
                                            {entry.id}
                                            {entry.tools ? '' : ' (tanpa tool)'}
                                        </option>
                                    ))}
                                </select>
                                {selectedModel && (
                                    <div className="flex items-center gap-1.5 text-[10.5px] text-kumo-subtle">
                                        <span className="rounded bg-kumo-tint px-1.5 py-0.5">
                                            {Math.round(selectedModel.contextWindow / 1000)}k context
                                        </span>
                                        {selectedModel.reasoning && (
                                            <span className="rounded bg-kumo-tint px-1.5 py-0.5">reasoning</span>
                                        )}
                                        {selectedModel.vision && (
                                            <span className="rounded bg-kumo-tint px-1.5 py-0.5">vision</span>
                                        )}
                                    </div>
                                )}
                            </header>

                            {!error && notice && (
                                <div
                                    role="status"
                                    className="bg-kumo-success-tint px-4 py-2 text-[12px] text-kumo-success"
                                >
                                    {notice}
                                </div>
                            )}

                            {error && (
                                <div
                                    role="alert"
                                    className="bg-kumo-danger-tint px-4 py-2 text-[12px] text-kumo-danger"
                                >
                                    {error}
                                </div>
                            )}

                            {settingsOpen && (
                                <div className="space-y-3 border-b border-kumo-line bg-kumo-elevated px-4 py-3">
                                    <div className="flex items-center justify-between">
                                        <p className="text-[12px] font-medium text-kumo-default">Provider AI</p>
                                        {deployment && (
                                            <button
                                                type="button"
                                                onClick={() => void importDeployment()}
                                                className="text-[11px] text-kumo-link"
                                            >
                                                Impor dari deployment
                                            </button>
                                        )}
                                    </div>

                                    {providers.map((provider) => (
                                        <div
                                            key={provider.id}
                                            className="flex flex-wrap items-center gap-2 rounded-md bg-kumo-base px-2.5 py-1.5 ring ring-kumo-hairline"
                                        >
                                            <div className="min-w-0 flex-1">
                                                <p className="truncate text-[12px] text-kumo-default">
                                                    {provider.label}
                                                    {provider.active && (
                                                        <span className="ml-2 rounded bg-kumo-success-tint px-1.5 py-0.5 text-[10px] text-kumo-success">
                                                            aktif
                                                        </span>
                                                    )}
                                                </p>
                                                <p className="truncate text-[10.5px] text-kumo-subtle">
                                                    {provider.baseUrl} · {provider.defaultModel ?? 'model bawaan'} ·{' '}
                                                    {provider.hasKey ? provider.keyPreview : 'tanpa key'}
                                                </p>
                                            </div>
                                            <Button
                                                variant="secondary"
                                                size="xs"
                                                type="button"
                                                onClick={() => void testProvider(provider)}
                                            >
                                                Tes
                                            </Button>
                                            {!provider.active && (
                                                <Button
                                                    variant="secondary"
                                                    size="xs"
                                                    type="button"
                                                    onClick={() => void useProvider(provider.id)}
                                                >
                                                    Pakai
                                                </Button>
                                            )}
                                            <Button
                                                variant="secondary-destructive"
                                                size="xs"
                                                type="button"
                                                onClick={() => setDeletingProvider(provider)}
                                            >
                                                Hapus
                                            </Button>
                                        </div>
                                    ))}

                                    <div className="grid gap-2 sm:grid-cols-2">
                                        <Field label="Nama provider">
                                            {({ id }) => (
                                                <input
                                                    id={id}
                                                    value={form.label}
                                                    onChange={(event) =>
                                                        setForm({ ...form, label: event.target.value })
                                                    }
                                                    placeholder="Nama provider"
                                                    className={inputClass}
                                                />
                                            )}
                                        </Field>
                                        <Field label="Base URL">
                                            {({ id }) => (
                                                <input
                                                    id={id}
                                                    value={form.baseUrl}
                                                    onChange={(event) =>
                                                        setForm({ ...form, baseUrl: event.target.value })
                                                    }
                                                    placeholder="https://api.example.com/v1"
                                                    className={inputClass}
                                                />
                                            )}
                                        </Field>
                                        <Field label="API key">
                                            {({ id }) => (
                                                <input
                                                    id={id}
                                                    value={form.apiKey}
                                                    onChange={(event) =>
                                                        setForm({ ...form, apiKey: event.target.value })
                                                    }
                                                    placeholder="API key (write-only)"
                                                    className={inputClass}
                                                />
                                            )}
                                        </Field>
                                        <Field label="Model default">
                                            {({ id }) => (
                                                <input
                                                    id={id}
                                                    value={form.defaultModel}
                                                    onChange={(event) =>
                                                        setForm({ ...form, defaultModel: event.target.value })
                                                    }
                                                    placeholder="Model default (opsional)"
                                                    className={inputClass}
                                                />
                                            )}
                                        </Field>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <label className="flex items-center gap-1.5 text-[11.5px] text-kumo-subtle">
                                            <input
                                                type="checkbox"
                                                checked={form.active}
                                                onChange={(event) => setForm({ ...form, active: event.target.checked })}
                                            />
                                            Jadikan aktif
                                        </label>
                                        <Button
                                            variant="primary"
                                            type="button"
                                            onClick={() => void saveProvider()}
                                            disabled={!form.label.trim() || !form.baseUrl.trim()}
                                        >
                                            Simpan provider
                                        </Button>
                                    </div>
                                </div>
                            )}

                            <div ref={transcript} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
                                {messages.length === 0 && (
                                    <div className="rounded-lg bg-kumo-elevated px-3 py-2.5 ring ring-kumo-hairline">
                                        <p className="text-[12.5px] text-kumo-default">Tanyakan kondisi platform.</p>
                                        <p className="mt-1 text-[11.5px] text-kumo-subtle">
                                            Contoh: “deploy mana yang gagal hari ini”, “berapa user aktif”, “apakah
                                            agent sehat”. Tool yang tersedia:{' '}
                                            {(status?.tools ?? []).join(', ') || 'belum ada'}.
                                        </p>
                                    </div>
                                )}

                                {messages.map((message) =>
                                    message.role === 'user' ? (
                                        <div key={message.id} className="flex justify-end">
                                            <div className="max-w-[80%] rounded-lg rounded-br-sm bg-kumo-brand/15 px-3 py-2">
                                                <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-kumo-strong">
                                                    {messageText(message)}
                                                </p>
                                            </div>
                                        </div>
                                    ) : (
                                        <div key={message.id} className="max-w-[92%] space-y-1.5">
                                            {message.parts.map((part, index) =>
                                                part.type === 'text' ? (
                                                    <p
                                                        key={`${message.id}-${index}`}
                                                        className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-kumo-default"
                                                    >
                                                        {part.text}
                                                    </p>
                                                ) : part.type.startsWith('tool-') ? (
                                                    <ToolPart key={part.toolCallId ?? index} part={part} />
                                                ) : null,
                                            )}
                                            {message.parts.length === 0 && (
                                                <p
                                                    role="status"
                                                    aria-live="polite"
                                                    className="animate-pulse text-[12px] text-kumo-subtle motion-reduce:animate-none"
                                                >
                                                    Berpikir…
                                                </p>
                                            )}
                                        </div>
                                    ),
                                )}
                            </div>

                            <form
                                className="flex items-end gap-2 border-t border-kumo-line px-4 py-3"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void send();
                                }}
                            >
                                <textarea
                                    value={prompt}
                                    onChange={(event) => setPrompt(event.target.value)}
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter' && !event.shiftKey) {
                                            event.preventDefault();
                                            void send();
                                        }
                                    }}
                                    rows={2}
                                    placeholder="Tanya tentang deployment, user, insiden, atau kesehatan platform…"
                                    className={`${inputClass} min-h-[40px] flex-1 resize-y`}
                                />
                                <Button
                                    variant="primary"
                                    type="submit"
                                    className="h-[40px]"
                                    disabled={busy || !prompt.trim()}
                                >
                                    {busy ? '…' : 'Kirim'}
                                </Button>
                            </form>
                        </section>
                    </div>
                )}
            </AdminShell>

            {archiving && (
                <ConfirmModal
                    open
                    onClose={() => setArchiving(null)}
                    title="Arsipkan percakapan"
                    description={archiving.title}
                    confirmLabel="Arsipkan"
                    onConfirm={() => {
                        const id = archiving.id;
                        setArchiving(null);
                        void archiveConversation(id);
                    }}
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        Percakapan dihapus dari daftar. Riwayatnya tidak lagi muncul di samping.
                    </p>
                </ConfirmModal>
            )}

            {deletingProvider && (
                <ConfirmModal
                    open
                    onClose={() => setDeletingProvider(null)}
                    title="Hapus provider AI"
                    description={deletingProvider.label}
                    onConfirm={() => void confirmDeleteProvider()}
                    processing={providerBusy}
                    confirmLabel="Hapus provider"
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        Provider beserta API key tersimpannya dihapus. Model dari provider ini tidak bisa dipakai lagi
                        sampai ditambahkan ulang.
                    </p>
                </ConfirmModal>
            )}
        </>
    );
}
