import './preview.css';

import { Badge, Button, Dot, Empty, Field, SectionLabel, Stat, statusLabel } from '../../resources/js/components/ui';
import {
    IconBoxFillDuo18,
    IconGear2FillDuo18,
    IconInboxArrowDownFillDuo18,
    IconLayers3FillDuo18,
    IconRocketFillDuo18,
} from 'nucleo-ui-essential-fill-duo-18';
import { DeploymentProcess, type DeploymentStage } from './vendor/deployment-process';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

const stages: DeploymentStage[] = [
    {
        id: 'init',
        label: 'Initializing',
        icon: IconGear2FillDuo18,
        estimate: 2600,
        logs: ['Running build in Washington, D.C. (iad1)', 'Retrieving list of deployment files…'],
    },
    {
        id: 'clone',
        label: 'Cloning',
        icon: IconInboxArrowDownFillDuo18,
        estimate: 2200,
        logs: ['Cloning github.com/acme/storefront (Branch: main, Commit: 3f2a1c9)', 'Cloning completed: 412ms'],
    },
    {
        id: 'install',
        label: 'Installing',
        icon: IconBoxFillDuo18,
        estimate: 4200,
        logs: ['Running "bun install"', 'Resolving 1,284 packages…', 'Linked 1,284 packages in 2.1s'],
    },
    {
        id: 'build',
        label: 'Building',
        icon: IconLayers3FillDuo18,
        estimate: 5200,
        logs: [
            'Running "next build"',
            'Creating an optimized production build…',
            'Compiled successfully',
            'Collecting page data…',
        ],
    },
    {
        id: 'deploy',
        label: 'Deploying',
        icon: IconRocketFillDuo18,
        estimate: 3000,
        logs: ['Uploading build outputs…', 'Deploying to 18 regions…', 'Assigning domains…'],
    },
];

const durations = [2400, 1900, 3800, 4600, 2700];

function Panel({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
    return (
        <section className="rounded-xl border border-kumo-line bg-kumo-base p-5">
            <h2 className="text-sm font-semibold text-kumo-strong">{title}</h2>
            {hint ? <p className="mt-1 text-[13px] text-kumo-subtle">{hint}</p> : null}
            <div className="mt-4">{children}</div>
        </section>
    );
}

function StageControl({
    activeIndex,
    setActiveIndex,
    status,
    setStatus,
    failNext,
    setFailNext,
    failAt,
    setFailAt,
    run,
    setRun,
}: {
    activeIndex: number;
    setActiveIndex: (n: number) => void;
    status: 'running' | 'ready' | 'error';
    setStatus: (s: 'running' | 'ready' | 'error') => void;
    failNext: boolean;
    setFailNext: (v: boolean) => void;
    failAt: number | null;
    setFailAt: (v: number | null) => void;
    run: number;
    setRun: (n: number) => void;
}) {
    // Mirrors the upstream preview: advance on a timer while running.
    useEffect(() => {
        if (status !== 'running') return;
        const timer = setTimeout(
            () => {
                if (failAt === activeIndex) setStatus('error');
                else if (activeIndex === stages.length - 1) setStatus('ready');
                else setActiveIndex(activeIndex + 1);
            },
            failAt === activeIndex ? durations[activeIndex] * 0.6 : durations[activeIndex],
        );
        return () => clearTimeout(timer);
    }, [activeIndex, status, failAt, setActiveIndex, setStatus]);

    const redeploy = () => {
        setFailAt(failNext ? 3 : null);
        setActiveIndex(0);
        setStatus('running');
        setRun(run + 1);
    };

    return (
        <div className="flex flex-wrap items-center gap-3">
            <button
                className="rounded-md border border-border bg-background px-3.5 py-1.5 font-medium text-sm shadow-xs transition-[background-color,transform] duration-150 ease-out hover:bg-muted active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
                disabled={status === 'running'}
                onClick={redeploy}
                type="button"
            >
                Redeploy
            </button>
            <label className="flex cursor-pointer select-none items-center gap-2 text-muted-foreground text-sm">
                <input
                    checked={failNext}
                    className="accent-foreground"
                    onChange={(event) => setFailNext(event.target.checked)}
                    type="checkbox"
                />
                Fail the build next time
            </label>
            <span className="ml-auto font-mono text-xs tabular-nums text-muted-foreground">
                {activeIndex + 1} / {stages.length} · {status}
            </span>
        </div>
    );
}

function App() {
    const [run, setRun] = useState(0);
    const [failNext, setFailNext] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);
    const [status, setStatus] = useState<'running' | 'ready' | 'error'>('running');
    const [failAt, setFailAt] = useState<number | null>(null);

    return (
        <main className="mx-auto flex max-w-4xl flex-col gap-5 px-6 py-10">
            <header>
                <h1 className="text-2xl font-semibold tracking-tight text-kumo-strong">Component preview</h1>
                <p className="mt-1 text-sm text-kumo-subtle">
                    A temporary page. Not committed, does not change the application.
                </p>
            </header>

            <Panel
                title="deployment-process"
                hint="The original component from commit 919755c, byte-identical, with its original Nucleo icons. The demo follows the author's official preview."
            >
                <div className="flex flex-col gap-6">
                    <StageControl
                        activeIndex={activeIndex}
                        setActiveIndex={setActiveIndex}
                        status={status}
                        setStatus={setStatus}
                        failNext={failNext}
                        setFailNext={setFailNext}
                        failAt={failAt}
                        setFailAt={setFailAt}
                        run={run}
                        setRun={setRun}
                    />
                    {/* max-w-xl is what the upstream preview uses; without it the
                        deck stretches to the panel width and the cards look
                        bloated compared with the author's demo. */}
                    <div className="flex min-h-[420px] w-full flex-col items-center justify-center px-2 py-6">
                        <div className="w-full max-w-xl">
                            <DeploymentProcess activeIndex={activeIndex} key={run} stages={stages} status={status} />
                        </div>
                    </div>
                </div>
            </Panel>

            <Panel title="Badge & Dot" hint="The shared status map from components/ui.tsx.">
                <div className="flex flex-wrap items-center gap-3">
                    {['running', 'ready', 'failed', 'queued', 'building', 'deploying'].map((s) => (
                        <Badge key={s} status={s} />
                    ))}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-4">
                    {['running', 'ready', 'failed', 'queued'].map((s) => (
                        <span key={s} className="flex items-center gap-2 text-[13px] text-kumo-subtle">
                            <Dot status={s} />
                            {statusLabel(s)}
                        </span>
                    ))}
                </div>
            </Panel>

            <Panel title="Stat" hint="Numbers from the server only, with no invented denominators.">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <Stat label="Failed jobs" value={2} hint="The worker needs review." />
                    <Stat label="Healthy nodes" value={1} hint="The Agent runs the containers." />
                    <Stat label="Not measured" value="-" hint="CPU/RAM are not available yet." />
                </div>
            </Panel>

            <Panel title="Field" hint="The label, hint, and error are linked through the same id.">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Email" hint="We send a verification link.">
                        {({ id, describedBy }) => (
                            <input id={id} aria-describedby={describedBy} className="h-10 rounded-lg border border-kumo-line bg-kumo-base px-3 text-sm" placeholder="name@example.com" />
                        )}
                    </Field>
                    <Field label="Subdomain" error="That subdomain is already taken.">
                        {({ id, describedBy }) => (
                            <input id={id} aria-describedby={describedBy} className="h-10 rounded-lg border border-kumo-danger bg-kumo-base px-3 text-sm" defaultValue="web" />
                        )}
                    </Field>
                </div>
            </Panel>

            <Panel title="Empty">
                <Empty title="No deployments yet" hint="The first deploy will appear here." />
            </Panel>

            <Panel title="Buttons">
                <div className="flex flex-wrap items-center gap-3">
                    <Button variant="primary">Save</Button>
                    <Button variant="secondary">Cancel</Button>
                    <Button variant="primary" disabled>
                        Processing
                    </Button>
                </div>
            </Panel>

            <footer className="pb-6 text-[12px] text-kumo-subtle">
                <SectionLabel>Note</SectionLabel>
                <p className="mt-2">
                    To change a value, edit <code className="font-mono">.scratch/component-preview/main.tsx</code>.
                </p>
            </footer>
        </main>
    );
}

createRoot(document.getElementById('root')!).render(<App />);
