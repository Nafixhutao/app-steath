"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActiveMember } from "@/lib/auth-client";
import { getProject } from "@/lib/projects-client";
import {
  deleteService,
  getService,
  serviceStatusLabel,
  setServiceAutoDeploy,
  type ServiceSummary,
} from "@/lib/services-client";
import { getError, useResource } from "@/lib/resource";
import { DeploymentsPanel } from "./deployments-panel";
import { EnvironmentPanel } from "./environment-panel";
import { CustomDomainPanel } from "./custom-domain-panel";
import { ConfigManifestPanel } from "./config-manifest-panel";
import { PreviewsPanel } from "./previews-panel";
import { RuntimePanel } from "./runtime-panel";
import { VolumePanel } from "./volume-panel";

import { dangerButtonClass, serviceMetaClass } from "@/components/ui-classes";

export const serviceTabbarClass = [
  "svc-tabbar flex [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
  "items-center gap-[2px] border-b border-[var(--color-border)] mb-[24px] overflow-x-auto",
  "[-webkit-overflow-scrolling:touch] [@media(max-width:640px)]:gap-0 [@media(max-width:640px)]:mb-[20px]",
  "[@media(max-width:640px)]:[scroll-snap-type:x_proximity]",
].join(" ");

export const deleteServiceConfirmClass = dangerButtonClass;

export const breadcrumbCurrentClass = [
  "[@media(max-width:600px)]:min-w-0 [@media(max-width:600px)]:max-w-[100%]",
  "[@media(max-width:600px)]:overflow-hidden [@media(max-width:600px)]:text-ellipsis",
  "[@media(max-width:600px)]:whitespace-nowrap text-ink-console",
].join(" ");

const TABS = [
  { id: "deployments", label: "Deployment" },
  { id: "previews", label: "Preview" },
  { id: "environment", label: "Environment" },
  { id: "domains", label: "Domain" },
  { id: "runtime", label: "Runtime" },
  { id: "settings", label: "Pengaturan" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/**
 * The header shows `owner/repo`, not the raw URL: a template URL may point at a
 * deep, percent-encoded folder, which is too long for a single line and is
 * already listed in Settings. Anything that is not an absolute URL falls back
 * to the raw value.
 */
function repoLabel(repoUrl: string): string {
  try {
    const segments = new URL(repoUrl).pathname.split("/").filter(Boolean);
    if (segments.length >= 2) return `${segments[0]}/${segments[1]}`;
  } catch {
    // Not an absolute URL; fall through to the raw value.
  }
  return repoUrl;
}

// Live state is a 6px dot plus text, never a tinted pill. The dot inherits
// `currentColor`, so one colour per state is enough.
function statusTone(status: string) {
  if (status === "running") return "text-accent";
  if (status === "deploying" || status === "building") return "text-[var(--color-warning)]";
  if (status === "failed" || status === "suspended") return "text-[var(--color-danger)]";
  return "text-ink-muted";
}

export function ServiceDetail({ serviceId }: { serviceId: string }) {
  const router = useRouter();
  const { data: activeMember } = useActiveMember();
  const [tab, setTab] = useState<TabId>("deployments");
  const tabbarRef = useRef<HTMLElement | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoDeployBusy, setAutoDeployBusy] = useState(false);
  // Delete failures share one slot next to the load error.
  const [actionError, setActionError] = useState("");
  // Better Auth stores multiple roles as a comma-separated string, so check the
  // parsed set rather than the raw value.
  const canManage =
    activeMember?.role
      .split(",")
      .some((role) => role.trim() === "owner" || role.trim() === "admin") ?? false;
  // Members are read-only for resources but may still trigger a Deployment.
  const canDeploy = Boolean(activeMember?.role);

  // On narrow screens the tab strip scrolls sideways; keep the selected tab in
  // view without moving the page vertically.
  useEffect(() => {
    tabbarRef.current
      ?.querySelector<HTMLElement>(".svc-tab.is-active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);

  const panel = useResource(async () => {
    const service = await getService(serviceId);
    // The Project name only decorates the breadcrumb; a failure here must not
    // hide the Service itself.
    const projectName = await getProject(service.projectId)
      .then((project) => project.name)
      .catch(() => "");
    return { service, projectName };
  }, [serviceId]);
  const service: ServiceSummary | null = panel.data?.service ?? null;
  const projectName = panel.data?.projectName ?? "";
  const loading = panel.loading;
  const error = panel.error;

  // Flag the strip only while tabs remain off-screen, which drives the fade
  // hint at its trailing edge.
  useEffect(() => {
    const tabbar = tabbarRef.current;
    if (!tabbar) return;
    const update = () => {
      const more = tabbar.scrollWidth - tabbar.clientWidth - tabbar.scrollLeft > 2;
      tabbar.dataset.overflow = more ? "true" : "false";
    };
    update();
    tabbar.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(tabbar);
    return () => {
      tabbar.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [service?.id, canManage]);

  async function toggleAutoDeploy(next: boolean) {
    if (!service) return;
    setAutoDeployBusy(true);
    setActionError("");
    try {
      const updated = await setServiceAutoDeploy(service.id, next);
      if (panel.data) panel.setData({ ...panel.data, service: updated });
    } catch (cause) {
      setActionError(getError(cause));
    } finally {
      setAutoDeployBusy(false);
    }
  }

  async function remove(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!service) return;
    setBusy(true);
    setActionError("");
    try {
      await deleteService(service.id, confirmation);
      router.push(`/dashboard/projects/${service.projectId}`);
    } catch (cause) {
      setActionError(getError(cause));
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="dashboard-content supabase-service-page">
        <div
          className="flex items-center gap-[10px] px-0 py-[40px] text-[13px] text-ink-muted"
          role="status"
        >
          <span
            className="h-[14px] w-[14px] animate-[svc-spin_0.7s_linear_infinite] rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-accent)]"
            aria-hidden="true"
          />
          Memuat Service…
        </div>
      </div>
    );
  }

  if (!service) {
    return (
      <div className="dashboard-content supabase-service-page">
        <p className="supabase-service-breadcrumb m-0 mb-[20px] flex flex-wrap items-center gap-[8px] text-[13px] text-ink-muted">
          <Link href="/dashboard/projects">Project</Link>
          <span aria-hidden="true">/</span>
          <span className={breadcrumbCurrentClass}>Tidak ditemukan</span>
        </p>
        <div className="rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[24px] py-[40px]">
          <h1 className="supabase-service-title m-0 text-left text-[24px]">
            Service tidak ditemukan
          </h1>
          <p className="m-0 mt-[4px] text-[14px] text-ink-muted">
            Service ini tidak ada di Organization aktif.
          </p>
          {error || actionError ? (
            <p
              className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
              role="alert"
            >
              {error || actionError}
            </p>
          ) : null}
          <Link
            className="mt-[16px] inline-block text-[13px] text-ink-muted no-underline hover:text-ink-console"
            href="/dashboard/projects"
          >
            ← Kembali ke Project
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-content supabase-service-page">
      <p className="supabase-service-breadcrumb m-0 mb-[20px] flex flex-wrap items-center gap-[8px] text-[13px] text-ink-muted">
        <Link href="/dashboard/projects">Project</Link>
        <span aria-hidden="true">/</span>
        <Link href={`/dashboard/projects/${service.projectId}`}>{projectName || "Project"}</Link>
        <span aria-hidden="true">/</span>
        <span className={breadcrumbCurrentClass}>{service.name}</span>
      </p>

      <header className="grid min-w-0 gap-[10px] pb-[20px]">
        <div className="flex flex-wrap items-center gap-[10px]">
          <h1 className="supabase-service-title m-0 text-left text-[24px]">{service.name}</h1>
          <span
            className={`inline-flex shrink-0 items-center gap-[6px] text-[12px] font-medium is-${service.status} ${statusTone(service.status)}`}
          >
            <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
            {serviceStatusLabel(service.status)}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-[8px_14px] text-[13px] text-ink-muted">
          <a
            className="svc-url-link inline-flex min-w-0 max-w-[100%] items-center gap-[6px] border-b border-[var(--color-border)] pb-[1px] text-[13px] no-underline hover:border-b-ink-muted"
            href={service.url}
            target="_blank"
            rel="noreferrer"
            title={`Buka ${service.platformHostname}`}
          >
            <span className="[overflow-wrap:anywhere]">{service.platformHostname}</span>
            <svg
              viewBox="0 0 16 16"
              width="12"
              height="12"
              aria-hidden="true"
              className="svc-url-icon text-ink-muted"
            >
              <path
                d="M6 3h7v7M13 3L7.5 8.5M9 13H3V7"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </a>
          <span
            className="svc-meta-item inline-flex min-w-0 max-w-[100%] items-center gap-[6px]"
            title={service.repoUrl}
          >
            <code className="inline-block max-w-[100%] overflow-hidden text-ellipsis whitespace-nowrap align-bottom">
              {repoLabel(service.repoUrl)}
            </code>
            <span className="shrink-0 text-ink-muted">@{service.branch}</span>
          </span>
          <span className="svc-meta-item inline-flex min-w-0 max-w-[100%] items-center gap-[6px] text-ink-muted">
            {service.cpuLimit} vCPU · {service.memoryLimitMb} MB RAM
          </span>
        </div>
      </header>

      {error || actionError ? (
        <p
          className="mb-[16px] rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          {error || actionError}
        </p>
      ) : null}

      <nav className={serviceTabbarClass} aria-label="Bagian Service" ref={tabbarRef}>
        {TABS.map((entry) => {
          // Read-only Members do not get the management tabs, and a Preview
          // environment cannot have Previews of its own.
          const hidden =
            ((entry.id === "environment" || entry.id === "settings") && !canManage) ||
            (entry.id === "previews" && service.previewOfServiceId !== null);
          if (hidden) return null;
          return (
            <button
              key={entry.id}
              type="button"
              className={`svc-tab relative cursor-pointer whitespace-nowrap border-0 bg-transparent px-[14px] pt-[10px] pb-[12px] text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[-2px] [@media(max-width:640px)]:min-h-[44px] [@media(max-width:640px)]:snap-start [@media(max-width:640px)]:px-[8px] ${tab === entry.id ? "text-ink after:absolute after:inset-x-[10px] after:-bottom-px after:h-[2px] after:rounded-t-[2px] after:bg-[var(--color-accent)] after:content-[''] [@media(max-width:640px)]:after:inset-x-[4px] is-active" : "text-ink-muted hover:text-ink-console"}`}
              aria-current={tab === entry.id ? "page" : undefined}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          );
        })}
      </nav>

      <div className="min-w-0">
        {tab === "deployments" ? (
          <DeploymentsPanel serviceId={service.id} canDeploy={canDeploy} canManage={canManage} />
        ) : null}

        {tab === "previews" ? (
          <PreviewsPanel
            serviceId={service.id}
            parentBranch={service.branch}
            isPreview={service.previewOfServiceId !== null}
            canManage={canManage}
          />
        ) : null}

        {tab === "environment" && canManage ? (
          <EnvironmentPanel serviceId={service.id} needsRedeploy={service.needsRedeploy} />
        ) : null}

        {tab === "domains" ? (
          <CustomDomainPanel serviceId={service.id} canManage={canManage} />
        ) : null}

        {tab === "runtime" ? (
          <>
            <RuntimePanel
              serviceId={service.id}
              canManage={canManage}
              hostname={service.platformHostname}
            />
            {canManage ? (
              <VolumePanel
                serviceId={service.id}
                needsRedeploy={service.needsRedeploy}
                canManage={canManage}
              />
            ) : null}
          </>
        ) : null}

        {tab === "settings" && canManage ? (
          <>
            <section
              className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
              aria-labelledby="configuration-heading"
            >
              <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
                <h2 id="configuration-heading">Konfigurasi</h2>
              </div>
              <dl className={serviceMetaClass}>
                <div>
                  <dt>Repository</dt>
                  <dd>
                    {service.repoUrl} @ {service.branch}
                  </dd>
                </div>
                <div>
                  <dt>Dockerfile</dt>
                  <dd>{service.dockerfilePath}</dd>
                </div>
                <div>
                  <dt>Port container</dt>
                  <dd>{service.containerPort}</dd>
                </div>
                <div>
                  <dt>Path health check</dt>
                  <dd>{service.healthPath ?? "Tidak ada"}</dd>
                </div>
                <div>
                  <dt>Subdomain platform</dt>
                  <dd>{service.platformHostname}</dd>
                </div>
                <div>
                  <dt>Batas resource</dt>
                  <dd>
                    {service.cpuLimit} vCPU · {service.memoryLimitMb} MB RAM
                  </dd>
                </div>
              </dl>
            </section>

            <section
              className="dashboard-section m-0 mb-[24px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
              aria-labelledby="auto-deploy-heading"
            >
              <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
                <h2 id="auto-deploy-heading">Auto-deploy</h2>
              </div>
              <p>
                Memulai Deployment saat <code>{service.branch}</code> menerima commit baru. Platform
                membaca branch head repository publik ini sekitar sekali semenit, jadi push langsung
                memicu Deployment; repository privat tidak dapat dibaca dan tetap manual.
                Mengaktifkannya akan men-deploy branch head saat ini pada pemeriksaan berikutnya.
              </p>
              <label className="flex items-start gap-[10px] text-[13px] text-ink-console">
                <input
                  type="checkbox"
                  checked={service.autoDeploy}
                  disabled={autoDeployBusy}
                  onChange={(event) => toggleAutoDeploy(event.target.checked)}
                  className="mt-[2px] h-[14px] w-[14px] accent-[var(--color-accent)]"
                />
                <span>
                  <strong className="font-medium text-ink">Deploy saat push</strong>
                  <span className="block text-[12px] text-ink-muted">
                    {autoDeployBusy ? "Menyimpan…" : `Memantau ${service.branch}`}
                  </span>
                </span>
              </label>
            </section>

            <ConfigManifestPanel serviceId={service.id} />

            <section
              className="dashboard-section organization-danger-zone m-0 mb-[24px] rounded-card border border-[rgba(239,95,107,0.28)] bg-[var(--color-surface)] p-[20px] [@media(max-width:600px)]:p-[16px]"
              aria-labelledby="danger-heading"
            >
              <div className="dashboard-section-heading flex flex-wrap items-center justify-between gap-[12px]">
                <h2 id="danger-heading">Area berbahaya</h2>
              </div>
              <p>
                Menghapus Service ini menghentikan container-nya dan menghapus Volume, Environment
                Variable, serta Domain-nya.
              </p>
              <form
                className="organization-settings-form m-0 mb-[16px] grid gap-[14px] rounded-card border border-[var(--color-border)] bg-[var(--color-console)] p-[16px] last:mb-0 [@media(max-width:760px)]:flex-col"
                onSubmit={remove}
              >
                <label>
                  Ketik <strong>{service.name}</strong> untuk konfirmasi
                  <input
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    autoComplete="off"
                    required
                  />
                </label>
                <button
                  className={deleteServiceConfirmClass}
                  type="submit"
                  disabled={busy || confirmation !== service.name}
                >
                  {busy ? "Menghapus…" : "Hapus Service"}
                </button>
              </form>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
