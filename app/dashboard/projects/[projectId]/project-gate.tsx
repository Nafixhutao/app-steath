import { ProjectDetail } from "./project-detail";

export const skeletonRowClass = [
  "h-[46px] mb-[8px] rounded-card bg-[var(--color-surface-raised)] animate-pulse",
  "last:mb-[0]",
].join(" ");

/**
 * Resolves the Project id and renders the detail panel. This runs inside the
 * page's Suspense boundary because `params` cannot be prerendered.
 */
export async function ProjectGate({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;

  return <ProjectDetail projectId={projectId} />;
}

export function ProjectGateFallback() {
  return (
    <div className="dashboard-content">
      <div role="status" aria-label="Memuat Project">
        <div className="dashboard-heading-skeleton w-[min(280px,60%)] h-[28px] rounded-control-sm bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="dashboard-heading-skeleton w-[min(170px,40%)] h-[14px] mt-[10px] rounded-control-sm bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="py-[8px]">
          <div className={skeletonRowClass} />
          <div className={skeletonRowClass} />
          <div className={skeletonRowClass} />
        </div>
        <span className="sr-only">Memuat Project…</span>
      </div>
    </div>
  );
}
