import { Button } from '@cloudflare/kumo';
import { Head } from '@inertiajs/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import ConsoleShell, {
    type ConsoleMember,
    type ConsoleOrganization,
    type ConsoleUser,
} from '../../components/console-shell';
import { Card, ConfirmModal, csrfToken, inputClass } from '../../components/ui';

interface AgentSession {
    id: string;
    title: string;
    repoUrl: string;
    baseRef: string;
    branch: string;
    model: string | null;
    status: string;
    lastError: string | null;
    createdAt: number;
    updatedAt: number;
    lastSeq: number;
}

interface AgentEvent {
    seq: number;
    kind: string;
    data: Record<string, unknown>;
    at: number;
}

interface AgentDiff {
    patch: string;
    files: string[];
    stat: string;
    branch: string;
    baseSha: string;
    truncated: boolean;
}

interface AgentInfo {
    service: string;
    codexVersion: string;
    activeSessions: number;
    maxSessions: number;
}

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const method = init.method ?? 'GET';
    const headers: Record<string, string> = { Accept: 'application/json' };

    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') headers['X-XSRF-TOKEN'] = csrfToken();

    const response = await fetch(path, {
        method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });

    if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
            message?: string;
            error?: { message?: string };
        };
        throw new Error(payload.message ?? payload.error?.message ?? 'The request failed.');
    }

    return (await response.json()) as T;
}

function formatClock(value: number): string {
    if (!Number.isFinite(value) || value <= 0) return 'none yet';
    const date = new Date(value);
    return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function statusTone(status: string): string {
    switch (status) {
        case 'working':
            return 'bg-kumo-brand/10 text-kumo-link';
        case 'idle':
            return 'bg-kumo-success-tint text-kumo-success';
        case 'failed':
            return 'bg-kumo-danger-tint text-kumo-danger';
        default:
            return 'bg-kumo-tint text-kumo-subtle';
    }
}

function scalar(value: unknown): string {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '';
}

function eventText(event: AgentEvent): string {
    const data = event.data ?? {};
    for (const key of ['text', 'message', 'content', 'summary', 'command']) {
        const value = data[key];
        if (typeof value === 'string' && value.trim()) return value;
    }
    if (event.kind === 'status') return `status: ${scalar(data.status)}`;
    if (event.kind === 'turn') return `turn ${scalar(data.status)}`;
    if (event.kind === 'usage') {
        return `${scalar(data.inputTokens) || '0'} input tokens · ${scalar(data.outputTokens) || '0'} output`;
    }
    return JSON.stringify(data);
}

export default function AiAgentIndex({
    user,
    organization,
    member,
    enabled,
}: {
    user: ConsoleUser;
    organization: ConsoleOrganization;
    member: ConsoleMember;
    enabled: boolean;
}) {
    const [info, setInfo] = useState<AgentInfo | null>(null);
    const [sessions, setSessions] = useState<AgentSession[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [events, setEvents] = useState<AgentEvent[]>([]);
    const [prompt, setPrompt] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [tab, setTab] = useState<'chat' | 'changes'>('chat');
    const [diff, setDiff] = useState<AgentDiff | null>(null);
    const [deleting, setDeleting] = useState<AgentSession | null>(null);
    const [deletingBusy, setDeletingBusy] = useState(false);

    const [repoUrl, setRepoUrl] = useState('');
    const [title, setTitle] = useState('');
    const [baseRef, setBaseRef] = useState('main');

    const lastSeq = useRef(0);
    const transcript = useRef<HTMLDivElement | null>(null);

    const selected = useMemo(() => sessions.find((item) => item.id === selectedId) ?? null, [sessions, selectedId]);

    const refreshSessions = useCallback(async () => {
        const list = await api<AgentSession[]>('/dashboard/ai-agent/sessions');
        setSessions(list);
        setSelectedId((current) => current ?? list[0]?.id ?? null);
    }, []);

    useEffect(() => {
        if (!enabled) return;

        void api<{ enabled: boolean; info: AgentInfo | null }>('/dashboard/ai-agent/status')
            .then((payload) => setInfo(payload.info))
            .catch(() => setInfo(null));
        void refreshSessions().catch((cause: Error) => setError(cause.message));
    }, [enabled, refreshSessions]);

    useEffect(() => {
        if (!enabled || !selectedId) return;

        setEvents([]);
        lastSeq.current = 0;

        const source = new EventSource(`/dashboard/ai-agent/sessions/${encodeURIComponent(selectedId)}/events?after=0`);

        source.addEventListener('agent', (message) => {
            try {
                const event = JSON.parse((message as MessageEvent).data) as AgentEvent;
                if (event.seq <= lastSeq.current) return;
                lastSeq.current = event.seq;
                setEvents((current) => [...current, event]);
            } catch {
                // An unknown frame is skipped; the next one still parses.
            }
        });

        source.onerror = () => {
            // EventSource reconnects on its own; the cursor is kept by the server.
        };

        return () => source.close();
    }, [enabled, selectedId]);

    useEffect(() => {
        const node = transcript.current;
        if (node) node.scrollTop = node.scrollHeight;
    }, [events]);

    const createSession = async () => {
        setError(null);
        setBusy(true);
        try {
            const created = await api<AgentSession>('/dashboard/ai-agent/sessions', {
                method: 'POST',
                body: { title, repoUrl, baseRef },
            });
            setTitle('');
            setRepoUrl('');
            setBaseRef('main');
            setSessions((current) => [created, ...current]);
            setSelectedId(created.id);
        } catch (cause) {
            setError((cause as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const sendPrompt = async () => {
        if (!selectedId || !prompt.trim()) return;
        const value = prompt.trim();
        setPrompt('');
        setError(null);
        try {
            await api(`/dashboard/ai-agent/sessions/${encodeURIComponent(selectedId)}/prompt`, {
                method: 'POST',
                body: { prompt: value },
            });
        } catch (cause) {
            setError((cause as Error).message);
            setPrompt(value);
        }
    };

    const interrupt = async () => {
        if (!selectedId) return;
        try {
            await api(`/dashboard/ai-agent/sessions/${encodeURIComponent(selectedId)}/interrupt`, { method: 'POST' });
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    const removeSession = async (id: string) => {
        setError(null);
        try {
            await api(`/dashboard/ai-agent/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
            setSessions((current) => current.filter((item) => item.id !== id));
            if (selectedId === id) setSelectedId(null);
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    const confirmRemoveSession = async () => {
        if (!deleting) return;
        setDeletingBusy(true);
        await removeSession(deleting.id);
        setDeletingBusy(false);
        setDeleting(null);
    };

    const loadDiff = async () => {
        if (!selectedId) return;
        setTab('changes');
        setDiff(null);
        try {
            setDiff(await api<AgentDiff>(`/dashboard/ai-agent/sessions/${encodeURIComponent(selectedId)}/diff`));
        } catch (cause) {
            setError((cause as Error).message);
        }
    };

    return (
        <>
            <Head title="AI Agent" />

            <ConsoleShell
                user={user}
                organization={organization}
                member={member}
                title="AI Agent"
                description="A Codex session on a public repository, running in a separate runtime."
            >
                {!enabled ? (
                    <Card padding="lg">
                        <p className="text-[13px] text-kumo-default">The AI Agent runtime is not configured.</p>
                        <p className="mt-1 text-[12.5px] text-kumo-subtle">
                            Set <code className="text-kumo-default">AI_AGENT_RUNTIME_URL</code> and{' '}
                            <code className="text-kumo-default">AI_AGENT_RUNTIME_SECRET</code> to enable Codex.
                        </p>
                    </Card>
                ) : (
                    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
                        <aside className="space-y-3">
                            <Card padding="sm">
                                <div className="flex items-center justify-between">
                                    <p className="text-[12px] font-medium text-kumo-default">Sessions</p>
                                    {info && (
                                        <span className="text-[10.5px] text-kumo-subtle">
                                            {info.activeSessions}/{info.maxSessions} active
                                        </span>
                                    )}
                                </div>

                                <div className="mt-2 space-y-1">
                                    {sessions.length === 0 && (
                                        <p className="text-[11.5px] text-kumo-subtle">No sessions yet.</p>
                                    )}
                                    {sessions.map((item) => (
                                        <div
                                            key={item.id}
                                            className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${
                                                item.id === selectedId ? 'bg-kumo-tint' : 'hover:bg-kumo-tint'
                                            }`}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setTab('chat');
                                                    setSelectedId(item.id);
                                                }}
                                                className="min-w-0 flex-1 text-left"
                                            >
                                                <span className="block truncate text-[12px] text-kumo-default">
                                                    {item.title}
                                                </span>
                                                <span className="mt-0.5 flex items-center gap-1.5">
                                                    <span
                                                        className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${statusTone(item.status)}`}
                                                    >
                                                        {item.status}
                                                    </span>
                                                    <span className="truncate text-[10px] text-kumo-subtle">
                                                        {item.branch || item.baseRef}
                                                    </span>
                                                </span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setDeleting(item)}
                                                aria-label={`Delete session ${item.title}`}
                                                className="flex size-8 shrink-0 items-center justify-center rounded-md text-[13px] text-kumo-subtle transition hover:bg-kumo-tint hover:text-kumo-danger"
                                            >
                                                <span aria-hidden="true">×</span>
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </Card>

                            <form
                                className="space-y-2 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-3"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void createSession();
                                }}
                            >
                                <p className="text-[12px] font-medium text-kumo-default">New session</p>
                                <input
                                    value={repoUrl}
                                    onChange={(event) => setRepoUrl(event.target.value)}
                                    placeholder="https://github.com/org/repo"
                                    className={inputClass}
                                    required
                                />
                                <input
                                    value={title}
                                    onChange={(event) => setTitle(event.target.value)}
                                    placeholder="Judul (opsional)"
                                    className={inputClass}
                                />
                                <input
                                    value={baseRef}
                                    onChange={(event) => setBaseRef(event.target.value)}
                                    placeholder="Base ref"
                                    className={inputClass}
                                />
                                <Button
                                    variant="primary"
                                    type="submit"
                                    disabled={busy || !repoUrl.trim()}
                                    className="w-full justify-center"
                                >
                                    {busy ? 'Creating…' : 'Start session'}
                                </Button>
                            </form>
                        </aside>

                        <Card as="section" className="flex min-h-[560px] flex-col">
                            {error && (
                                <div className="bg-kumo-danger-tint px-4 py-2 text-[12px] text-kumo-danger">
                                    {error}
                                </div>
                            )}

                            {selected ? (
                                <>
                                    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-kumo-line px-4 py-2.5">
                                        <div className="min-w-0">
                                            <p className="truncate text-[13px] text-kumo-strong">{selected.title}</p>
                                            <p className="truncate text-[11px] text-kumo-subtle">
                                                {selected.repoUrl} · {selected.branch || selected.baseRef}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <div
                                                role="tablist"
                                                aria-label="Session view"
                                                className="flex items-center gap-1"
                                            >
                                                <button
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={tab === 'chat'}
                                                    onClick={() => setTab('chat')}
                                                    className={`border-b-2 px-2 py-1 text-[11.5px] transition ${
                                                        tab === 'chat'
                                                            ? 'border-kumo-brand text-kumo-strong'
                                                            : 'border-transparent text-kumo-subtle hover:text-kumo-default'
                                                    }`}
                                                >
                                                    Chat
                                                </button>
                                                <button
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={tab === 'changes'}
                                                    onClick={() => void loadDiff()}
                                                    className={`border-b-2 px-2 py-1 text-[11.5px] transition ${
                                                        tab === 'changes'
                                                            ? 'border-kumo-brand text-kumo-strong'
                                                            : 'border-transparent text-kumo-subtle hover:text-kumo-default'
                                                    }`}
                                                >
                                                    Changes
                                                </button>
                                            </div>
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                type="button"
                                                onClick={() => void interrupt()}
                                            >
                                                Stop
                                            </Button>
                                        </div>
                                    </header>

                                    {tab === 'chat' ? (
                                        <>
                                            <div
                                                ref={transcript}
                                                className="flex-1 space-y-2 overflow-y-auto px-4 py-3"
                                            >
                                                {events.length === 0 && (
                                                    <p className="text-[12px] text-kumo-subtle">
                                                        No events yet. Send a prompt to start.
                                                    </p>
                                                )}
                                                {events.map((event) => (
                                                    <div
                                                        key={`${event.seq}`}
                                                        className="rounded-md bg-kumo-elevated px-3 py-2 ring ring-kumo-hairline"
                                                    >
                                                        <div className="flex items-center gap-2">
                                                            <span className="rounded bg-kumo-tint px-1.5 py-0.5 text-[9.5px] tracking-wide text-kumo-subtle uppercase">
                                                                {event.kind}
                                                            </span>
                                                            <span className="text-[10px] text-kumo-subtle">
                                                                {formatClock(event.at)}
                                                            </span>
                                                        </div>
                                                        <pre className="mt-1.5 whitespace-pre-wrap font-sans text-[12.5px] leading-relaxed text-kumo-default">
                                                            {eventText(event)}
                                                        </pre>
                                                    </div>
                                                ))}
                                            </div>

                                            <form
                                                className="flex items-end gap-2 border-t border-kumo-line px-4 py-3"
                                                onSubmit={(event) => {
                                                    event.preventDefault();
                                                    void sendPrompt();
                                                }}
                                            >
                                                <textarea
                                                    value={prompt}
                                                    onChange={(event) => setPrompt(event.target.value)}
                                                    rows={2}
                                                    placeholder="Write instructions for the agent…"
                                                    className={`${inputClass} min-h-[40px] flex-1 resize-y`}
                                                />
                                                <Button variant="primary" type="submit" disabled={!prompt.trim()}>
                                                    Send
                                                </Button>
                                            </form>
                                        </>
                                    ) : (
                                        <div className="flex-1 overflow-auto px-4 py-3">
                                            {diff === null ? (
                                                <p className="text-[12px] text-kumo-subtle">Loading diff…</p>
                                            ) : diff.files.length === 0 ? (
                                                <p className="text-[12px] text-kumo-subtle">No changes yet.</p>
                                            ) : (
                                                <>
                                                    <p className="mb-2 text-[11.5px] text-kumo-subtle">
                                                        {diff.files.length} file · {diff.branch}
                                                    </p>
                                                    <pre className="overflow-x-auto rounded-md bg-kumo-control p-3 ring ring-kumo-hairline text-[11.5px] leading-relaxed text-kumo-default">
                                                        {diff.patch}
                                                    </pre>
                                                </>
                                            )}
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className="flex flex-1 items-center justify-center px-4 py-10">
                                    <p className="text-[12.5px] text-kumo-subtle">
                                        Select a session or create a new one.
                                    </p>
                                </div>
                            )}
                        </Card>
                    </div>
                )}
            </ConsoleShell>

            {deleting && (
                <ConfirmModal
                    open
                    onClose={() => setDeleting(null)}
                    title="Delete AI Agent session"
                    description={deleting.title}
                    onConfirm={() => void confirmRemoveSession()}
                    processing={deletingBusy}
                    confirmLabel="Delete session"
                >
                    <p className="text-[12.5px] text-kumo-subtle">
                        The session is stopped and its conversation history is removed from the list. Changes already
                        pushed to the branch stay safe.
                    </p>
                </ConfirmModal>
            )}
        </>
    );
}
