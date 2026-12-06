import { useEffect, useRef, useState } from 'react';

type ConnectionState = 'connecting' | 'open' | 'closed' | 'error';

/**
 * Subscribes to one of the Control Plane's SSE log relays and renders the
 * lines in a terminal. Build logs carry a `sequence`, so a reconnect resumes
 * from the last rendered line instead of replaying the whole build.
 */
export default function LogStream({
    url,
    event = 'log',
    live = true,
    empty = 'Belum ada log.',
    height = 'h-[320px]',
}: {
    url: string;
    event?: string;
    live?: boolean;
    empty?: string;
    height?: string;
}) {
    const [lines, setLines] = useState<string[]>([]);
    const [state, setState] = useState<ConnectionState>('connecting');
    const box = useRef<HTMLDivElement>(null);
    const cursor = useRef(0);

    useEffect(() => {
        setLines([]);
        setState('connecting');
        cursor.current = 0;

        let stopped = false;
        let source: EventSource | null = null;
        let retry: ReturnType<typeof setTimeout> | null = null;
        let sawSequence = false;
        let replaceOnNext = false;

        const connect = () => {
            if (stopped) return;

            const target = new URL(url, window.location.origin);
            target.searchParams.set('after', String(cursor.current));

            source = new EventSource(target.toString());

            source.addEventListener('open', () => setState('open'));
            source.addEventListener(event, (message) => {
                let line = message.data;

                try {
                    const payload = JSON.parse(message.data) as { message?: string; sequence?: number };
                    if (typeof payload.sequence === 'number') {
                        sawSequence = true;
                        cursor.current = payload.sequence;
                    }
                    line = payload.message ?? message.data;
                } catch {
                    // A plain-text relay is still a valid line.
                }

                if (replaceOnNext) {
                    replaceOnNext = false;
                    setLines([line]);
                    return;
                }

                setLines((current) => [...current.slice(-1999), line]);
            });
            source.addEventListener('error', () => {
                source?.close();
                source = null;
                setState(live ? 'error' : 'closed');

                if (live && !stopped) {
                    // Without a sequence cursor, the server replays `tail` lines on
                    // reconnect, so replace the buffer once the fresh snapshot arrives.
                    if (!sawSequence) replaceOnNext = true;
                    retry = setTimeout(connect, 1500);
                }
            });
        };

        connect();

        return () => {
            stopped = true;
            source?.close();
            if (retry) clearTimeout(retry);
        };
    }, [url, event, live]);

    useEffect(() => {
        if (box.current) box.current.scrollTop = box.current.scrollHeight;
    }, [lines]);

    return (
        <div className="overflow-hidden rounded-lg bg-kumo-elevated ring ring-kumo-hairline">
            <div className="flex items-center gap-2 border-b border-kumo-line px-4 py-2">
                <span
                    className={`size-1.5 rounded-full ${
                        state === 'open'
                            ? 'bg-kumo-success'
                            : state === 'error'
                              ? 'bg-kumo-danger'
                              : state === 'closed'
                                ? 'bg-kumo-interact'
                                : 'bg-kumo-warning'
                    }`}
                />
                <span className="text-[11px] tracking-wide text-kumo-subtle uppercase">
                    {state === 'open'
                        ? 'Terhubung'
                        : state === 'error'
                          ? 'Menyambung ulang'
                          : state === 'closed'
                            ? 'Selesai'
                            : 'Menyambung'}
                </span>
                <span className="ml-auto font-mono text-[11px] text-kumo-subtle tabular-nums">
                    {lines.length} baris
                </span>
            </div>

            <div
                ref={box}
                className={`${height} overflow-y-auto px-4 py-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-kumo-default`}
            >
                {lines.length === 0 ? (
                    <p className="text-kumo-subtle">{empty}</p>
                ) : (
                    lines.map((line, index) => <div key={`${line}-${index}`}>{line || ' '}</div>)
                )}
            </div>
        </div>
    );
}
