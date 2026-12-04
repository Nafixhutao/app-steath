import { Head } from '@inertiajs/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import AdminShell, { formatTime, type AdminUser } from '../../components/admin-shell';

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

const inputClass =
    'h-[34px] w-full rounded-md border border-white/10 bg-black/40 px-2.5 text-[12.5px] text-zinc-100 outline-none focus:border-[#f6821f]';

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
        <div className="rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2">
            <div className="flex items-baseline justify-between text-[11px] text-zinc-500">
                <span>Budget hari ini</span>
                <span className="tabular-nums text-zinc-400">
                    {spent.toLocaleString('id-ID')} / {usage.budgetTokens.toLocaleString('id-ID')}
                </span>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
                <div
                    className={`h-full ${percent > 90 ? 'bg-red-400' : 'bg-[#f6821f]'}`}
                    style={{ width: `${percent}%` }}
                />
            </div>
            <p className="mt-1 text-[10.5px] text-zinc-600">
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
        <div className="rounded-md border border-white/10 bg-black/25">
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
            >
                <span
                    className={`size-1.5 shrink-0 rounded-full ${
                        running ? 'animate-pulse bg-amber-400' : failed ? 'bg-red-400' : 'bg-emerald-400'
                    }`}
                />
                <span className="font-mono text-[11px] text-zinc-300">{part.toolName ?? part.type}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-zinc-500">
                    {running ? 'menjalankan…' : (output?.summary ?? output?.error ?? '')}
                </span>
                <span className="text-[10px] text-zinc-600">{open ? '−' : '+'}</span>
            </button>
            {open && (
                <div className="border-t border-white/5 px-2.5 py-2">
                    {output?.href && (
                        <a href={output.href} className="mb-1.5 inline-block text-[11px] text-[#f9a45c] no-underline">
                            Buka {output.href} →
                        </a>
                    )}
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-[11px] leading-relaxed text-zinc-400">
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
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [providers, setProviders] = useState<Provider[]>([]);
    const [deployment, setDeployment] = useState<DeploymentProvider | null>(null);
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

    const testProvider = async (provider: Provider) => {
        setError(null);
        try {
            const result = await api<{ ok: boolean; models?: number; message?: string }>(
                '/admin/ai-chat/providers/test',
                {
                    method: 'POST',
                    body: { id: provider.id },
                },
            );
            setError(result.ok ? `Provider OK, ${result.models ?? 0} model tersedia.` : (result.message ?? 'Gagal.'));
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
                    <button
                        type="button"
                        onClick={() => {
                            setSettingsOpen((value) => !value);
                            if (!settingsOpen) void refreshProviders().catch(() => undefined);
                        }}
                        className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-200"
                    >
                        Provider AI
                    </button>
                }
            >
                {!enabled ? (
                    <div className="rounded-lg border border-white/10 bg-white/[0.02] p-5">
                        <p className="text-[13px] text-zinc-300">Console Assistant belum diaktifkan.</p>
                        <p className="mt-1 text-[12.5px] text-zinc-500">
                            Set <code className="text-zinc-300">ADMIN_ASSISTANT_ENABLED=true</code> pada deployment ini.
                        </p>
                    </div>
                ) : (
                    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
                        <aside className="space-y-3">
                            <button
                                type="button"
                                onClick={() =>
                                    void createConversation().catch((cause: Error) => setError(cause.message))
                                }
                                className="h-[34px] w-full rounded-md bg-[#f6821f] text-[12.5px] font-medium text-[#07130d]"
                            >
                                Percakapan baru
                            </button>

                            <ContextMeter usage={status?.usage ?? null} model={selectedModel} />

                            {loading && <p className="px-1 text-[11px] text-zinc-500">Memuat percakapan…</p>}

                            <div className="rounded-lg border border-white/10 bg-white/[0.02] p-2">
                                {conversations.length === 0 && (
                                    <p className="px-1 py-1.5 text-[11.5px] text-zinc-500">Belum ada percakapan.</p>
                                )}
                                {conversations.map((conversation) => (
                                    <div
                                        key={conversation.id}
                                        className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 ${
                                            conversation.id === selectedId ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => void openConversation(conversation.id)}
                                            className="min-w-0 flex-1 text-left"
                                        >
                                            <span className="block truncate text-[12px] text-zinc-200">
                                                {conversation.title}
                                            </span>
                                            <span className="text-[10px] text-zinc-600">
                                                {formatTime(conversation.updatedAt)}
                                            </span>
                                        </button>
                                        <button
                                            type="button"
                                            title="Arsipkan"
                                            onClick={() => void archiveConversation(conversation.id)}
                                            className="text-[13px] text-zinc-600 transition hover:text-red-400"
                                        >
                                            ×
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </aside>

                        <section className="flex min-h-[600px] flex-col rounded-lg border border-white/10 bg-white/[0.02]">
                            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
                                <select
                                    value={model}
                                    onChange={(event) => setModel(event.target.value)}
                                    className="h-[30px] max-w-[280px] rounded-md border border-white/10 bg-black/40 px-2 text-[12px] text-zinc-200 outline-none focus:border-[#f6821f]"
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
                                    <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-500">
                                        <span className="rounded bg-white/5 px-1.5 py-0.5">
                                            {Math.round(selectedModel.contextWindow / 1000)}k context
                                        </span>
                                        {selectedModel.reasoning && (
                                            <span className="rounded bg-white/5 px-1.5 py-0.5">reasoning</span>
                                        )}
                                        {selectedModel.vision && (
                                            <span className="rounded bg-white/5 px-1.5 py-0.5">vision</span>
                                        )}
                                    </div>
                                )}
                            </header>

                            {error && (
                                <div className="border-b border-amber-400/20 bg-amber-400/10 px-4 py-2 text-[12px] text-amber-200">
                                    {error}
                                </div>
                            )}

                            {settingsOpen && (
                                <div className="space-y-3 border-b border-white/10 bg-black/20 px-4 py-3">
                                    <div className="flex items-center justify-between">
                                        <p className="text-[12px] font-medium text-zinc-300">Provider AI</p>
                                        {deployment && (
                                            <button
                                                type="button"
                                                onClick={() => void importDeployment()}
                                                className="text-[11px] text-[#f9a45c]"
                                            >
                                                Impor dari deployment
                                            </button>
                                        )}
                                    </div>

                                    {providers.map((provider) => (
                                        <div
                                            key={provider.id}
                                            className="flex flex-wrap items-center gap-2 rounded-md border border-white/5 bg-white/[0.02] px-2.5 py-1.5"
                                        >
                                            <div className="min-w-0 flex-1">
                                                <p className="truncate text-[12px] text-zinc-200">
                                                    {provider.label}
                                                    {provider.active && (
                                                        <span className="ml-2 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400">
                                                            aktif
                                                        </span>
                                                    )}
                                                </p>
                                                <p className="truncate text-[10.5px] text-zinc-600">
                                                    {provider.baseUrl} · {provider.defaultModel ?? 'model bawaan'} ·{' '}
                                                    {provider.hasKey ? provider.keyPreview : 'tanpa key'}
                                                </p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => void testProvider(provider)}
                                                className="rounded border border-white/10 px-2 py-0.5 text-[10.5px] text-zinc-400"
                                            >
                                                Tes
                                            </button>
                                            {!provider.active && (
                                                <button
                                                    type="button"
                                                    onClick={() => void useProvider(provider.id)}
                                                    className="rounded border border-white/10 px-2 py-0.5 text-[10.5px] text-zinc-400"
                                                >
                                                    Pakai
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => void deleteProvider(provider.id)}
                                                className="rounded border border-white/10 px-2 py-0.5 text-[10.5px] text-red-400"
                                            >
                                                Hapus
                                            </button>
                                        </div>
                                    ))}

                                    <div className="grid gap-2 sm:grid-cols-2">
                                        <input
                                            value={form.label}
                                            onChange={(event) => setForm({ ...form, label: event.target.value })}
                                            placeholder="Nama provider"
                                            className={inputClass}
                                        />
                                        <input
                                            value={form.baseUrl}
                                            onChange={(event) => setForm({ ...form, baseUrl: event.target.value })}
                                            placeholder="https://api.example.com/v1"
                                            className={inputClass}
                                        />
                                        <input
                                            value={form.apiKey}
                                            onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                                            placeholder="API key (write-only)"
                                            className={inputClass}
                                        />
                                        <input
                                            value={form.defaultModel}
                                            onChange={(event) => setForm({ ...form, defaultModel: event.target.value })}
                                            placeholder="Model default (opsional)"
                                            className={inputClass}
                                        />
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <label className="flex items-center gap-1.5 text-[11.5px] text-zinc-400">
                                            <input
                                                type="checkbox"
                                                checked={form.active}
                                                onChange={(event) => setForm({ ...form, active: event.target.checked })}
                                            />
                                            Jadikan aktif
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => void saveProvider()}
                                            disabled={!form.label.trim() || !form.baseUrl.trim()}
                                            className="rounded-md bg-[#f6821f] px-3 py-1.5 text-[11.5px] font-medium text-[#07130d] disabled:opacity-50"
                                        >
                                            Simpan provider
                                        </button>
                                    </div>
                                </div>
                            )}

                            <div ref={transcript} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
                                {messages.length === 0 && (
                                    <div className="rounded-lg border border-white/5 bg-black/20 px-3 py-2.5">
                                        <p className="text-[12.5px] text-zinc-300">Tanyakan kondisi platform.</p>
                                        <p className="mt-1 text-[11.5px] text-zinc-500">
                                            Contoh: “deploy mana yang gagal hari ini”, “berapa user aktif”, “apakah
                                            agent sehat”. Tool yang tersedia: {(status?.tools ?? []).join(', ') || '—'}.
                                        </p>
                                    </div>
                                )}

                                {messages.map((message) =>
                                    message.role === 'user' ? (
                                        <div key={message.id} className="flex justify-end">
                                            <div className="max-w-[80%] rounded-lg rounded-br-sm bg-[#f6821f]/15 px-3 py-2">
                                                <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-zinc-100">
                                                    {messageText(message)}
                                                </p>
                                            </div>
                                        </div>
                                    ) : (
                                        <div key={message.id} className="max-w-[92%] space-y-1.5">
                                            {message.parts.map((part, index) =>
                                                part.type === 'text' ? (
                                                    <p
                                                        key={index}
                                                        className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-zinc-200"
                                                    >
                                                        {part.text}
                                                    </p>
                                                ) : part.type.startsWith('tool-') ? (
                                                    <ToolPart key={part.toolCallId ?? index} part={part} />
                                                ) : null,
                                            )}
                                            {message.parts.length === 0 && (
                                                <p className="animate-pulse text-[12px] text-zinc-500">Berpikir…</p>
                                            )}
                                        </div>
                                    ),
                                )}
                            </div>

                            <form
                                className="flex items-end gap-2 border-t border-white/10 px-4 py-3"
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
                                    className="min-h-[40px] flex-1 resize-y rounded-md border border-white/10 bg-black/40 px-2.5 py-2 text-[12.5px] text-zinc-100 outline-none focus:border-[#f6821f]"
                                />
                                <button
                                    type="submit"
                                    disabled={busy || !prompt.trim()}
                                    className="h-[40px] rounded-md bg-[#f6821f] px-3.5 text-[12.5px] font-medium text-[#07130d] disabled:opacity-50"
                                >
                                    {busy ? '…' : 'Kirim'}
                                </button>
                            </form>
                        </section>
                    </div>
                )}
            </AdminShell>
        </>
    );
}
