import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, LinkButton } from './ui';

interface State {
    error: Error | null;
}

/**
 * Last line of defence: a render error shows a recoverable panel instead of a
 * blank screen. Keyed by URL at the app root so navigating to another page
 * resets it.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
    state: State = { error: null };

    static getDerivedStateFromError(error: Error): State {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        console.error('Render error:', error, info.componentStack);
    }

    render() {
        if (!this.state.error) {
            return this.props.children;
        }

        return (
            <div className="flex min-h-screen items-center justify-center bg-kumo-canvas px-6 text-kumo-strong">
                <div className="w-full max-w-md rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line p-6 text-center">
                    <h1 className="text-[16px] font-semibold text-kumo-strong">Something went wrong on this page</h1>
                    <p className="mt-2 text-[12.5px] text-kumo-subtle">
                        The page failed to render. No data is lost — try reloading, or go back to the Dashboard.
                    </p>
                    <pre className="mt-3 max-h-32 overflow-auto rounded-md bg-kumo-elevated ring ring-kumo-hairline p-2 text-left font-mono text-[11px] text-kumo-danger">
                        {this.state.error.message}
                    </pre>
                    <div className="mt-5 flex items-center justify-center gap-2">
                        <Button variant="secondary" type="button" onClick={() => this.setState({ error: null })}>
                            Try again
                        </Button>
                        <LinkButton variant="primary" href="/dashboard">
                            Back to the Dashboard
                        </LinkButton>
                    </div>
                </div>
            </div>
        );
    }
}
