import type { BackupStatus } from "./backups-client";
import type { CustomDomainCertificateStatus, CustomDomainStatus } from "./custom-domains-client";
import type { DatabaseStatus } from "./databases-client";
import type { DeploymentStatus } from "./deployments-client";
import type { ServiceStatus } from "./services-client";
import type { StorageBucketStatus } from "./storage-client";

/**
 * The console's one vocabulary for resource state.
 *
 * Every surface used to re-derive a label and a colour from the same string, so
 * one state could mean "warning" in a list and "danger" in a detail panel. A
 * status now maps to exactly one `{label, tone}` pair, and the closed union means
 * a new state fails to compile until its pair exists.
 */

export type StatusTone = "positive" | "progress" | "negative" | "muted";

export type StatusPresentation = { label: string; tone: StatusTone };

/**
 * Looks up a status that arrived as a plain string. The console's own maps stay
 * closed unions; this is the one place an unknown value degrades to its raw name
 * and a muted tone instead of a blank cell.
 */
export function presentationOf(
  map: Record<string, StatusPresentation>,
  status: string,
): StatusPresentation {
  return map[status] ?? { label: status, tone: "muted" };
}

/** Text colour for a dot or an inline status line. */
export const statusToneClass: Record<StatusTone, string> = {
  positive: "text-accent",
  progress: "text-[var(--color-warning)]",
  negative: "text-[var(--color-danger)]",
  muted: "text-ink-muted",
};

/** Fill colour for a dot that carries its own background. */
export const statusToneFillClass: Record<StatusTone, string> = {
  positive: "bg-accent",
  progress: "bg-[var(--color-warning)]",
  negative: "bg-[var(--color-danger)]",
  muted: "bg-ink-muted",
};

export const SERVICE_STATUS = {
  not_deployed: { label: "Belum di-deploy", tone: "muted" },
  deploying: { label: "Sedang deploy", tone: "progress" },
  running: { label: "Berjalan", tone: "positive" },
  stopped: { label: "Berhenti", tone: "muted" },
  failed: { label: "Gagal", tone: "negative" },
  suspended: { label: "Ditangguhkan", tone: "progress" },
} satisfies Record<ServiceStatus, StatusPresentation>;

export const DEPLOYMENT_STATUS = {
  queued: { label: "Menunggu", tone: "progress" },
  building: { label: "Build", tone: "progress" },
  deploying: { label: "Deploy", tone: "progress" },
  running: { label: "Berjalan", tone: "positive" },
  failed: { label: "Gagal", tone: "negative" },
  cancelled: { label: "Dibatalkan", tone: "muted" },
} satisfies Record<DeploymentStatus, StatusPresentation>;

export const DATABASE_STATUS = {
  provisioning: { label: "Menyiapkan", tone: "progress" },
  running: { label: "Berjalan", tone: "positive" },
  stopped: { label: "Berhenti", tone: "muted" },
  failed: { label: "Gagal", tone: "negative" },
} satisfies Record<DatabaseStatus, StatusPresentation>;

export const BUCKET_STATUS = {
  provisioning: { label: "Menyiapkan", tone: "progress" },
  ready: { label: "Siap", tone: "positive" },
  failed: { label: "Gagal", tone: "negative" },
} satisfies Record<StorageBucketStatus, StatusPresentation>;

export const CUSTOM_DOMAIN_STATUS = {
  pending: { label: "Menunggu verifikasi", tone: "progress" },
  active: { label: "Aktif", tone: "positive" },
  failed: { label: "Verifikasi gagal", tone: "negative" },
} satisfies Record<CustomDomainStatus, StatusPresentation>;

export const CERTIFICATE_STATUS = {
  pending: { label: "Menunggu verifikasi", tone: "progress" },
  issued: { label: "Terbit", tone: "positive" },
  failed: { label: "Belum terbit", tone: "negative" },
} satisfies Record<CustomDomainCertificateStatus, StatusPresentation>;

export const BACKUP_STATUS = {
  pending: { label: "Menunggu", tone: "progress" },
  running: { label: "Berjalan", tone: "progress" },
  completed: { label: "Selesai", tone: "positive" },
  failed: { label: "Gagal", tone: "negative" },
} satisfies Record<BackupStatus, StatusPresentation>;
