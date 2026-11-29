"use client";

import { useCallback, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Loader2,
  Lock,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  createProjectStorageBucket,
  deleteProjectStorageBucket,
  getProjectStorage,
  revealProjectStorageBucketSecret,
  type StorageBucketStatus,
  type StorageBucketSummary,
} from "@/lib/storage-client";
import { QUOTAS } from "@/lib/platform/quota-limits";
import { getError, useResource } from "@/lib/resource";
import { formatDateTime } from "@/lib/format";
import { useToast } from "@/components/toast-context";
import { ModalDialog } from "@/components/supabase-modal";

import {
  credentialActionClass,
  credentialRowClass,
  credentialToggleClass,
  credentialValueClass,
  dangerButtonClass,
  modalCloseClass,
  secondaryButtonClass,
  serviceDeleteButtonClass,
} from "@/components/ui-classes";

const STATUS_LABELS: Record<StorageBucketStatus, string> = {
  provisioning: "Menyiapkan",
  ready: "Siap",
  failed: "Gagal",
};

/** S3 bucket names: 3–63 characters, lowercase alphanumeric and dashes only. */
const BUCKET_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

const MAX_QUOTA_MB = QUOTAS.bucketStorageMb;
const QUOTA_CHOICES = [256, 512, QUOTAS.bucketStorageMb].filter(
  (value, index, values) => value <= QUOTAS.bucketStorageMb && values.indexOf(value) === index,
);

const copyButtonClass = [
  credentialToggleClass,
  "min-w-[32px]! min-h-[32px]! rounded-control-sm",
].join(" ");
const fieldLabelClass = "mb-[6px] block text-[12.5px]! text-ink-muted!";
const inputClass = [
  "w-full h-[36px] py-0 px-[12px] rounded-control border border-[var(--color-border)]",
  "bg-[var(--color-surface)] text-[13px] text-ink outline-none",
  "[transition:border-color_150ms] focus:border-[var(--color-accent)]",
].join(" ");
const modalChromeClass = "bg-[var(--color-surface)]! border-[var(--color-border)]!";

/** The API reports a bare hostname; the browser always talks to it over TLS. */
function endpointBase(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** Path-style addressing: the bucket is the first path segment after the host. */
function bucketUrl(bucket: StorageBucketSummary): string {
  return `${endpointBase(bucket.endpoint)}/${bucket.objectName}`;
}

function usageLabel(bucket: StorageBucketSummary): string {
  return bucket.usageMb === null ? "—" : `${bucket.usageMb} MB dari ${bucket.quotaMb} MB`;
}

/** A label/value pair with its own copy button, as in the Database credentials card. */
function CopyValue({ label, value }: { label: string; value: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  function copy() {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      toast.success(`${label} disalin`);
    });
  }

  return (
    <div className={credentialRowClass}>
      <span className="flex items-center gap-[8px] text-[11.5px] font-normal text-ink-muted">
        {label}
        {copied ? (
          <span className="text-[11px] font-medium text-accent" role="status">
            Tersalin
          </span>
        ) : null}
      </span>
      <div className="flex min-w-0 items-start gap-[10px]">
        <span className={credentialValueClass}>{value}</span>
        <button
          type="button"
          className={copyButtonClass}
          onClick={copy}
          aria-label={`Salin ${label.toLowerCase()}`}
          title={`Salin ${label.toLowerCase()}`}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

/**
 * The secret key is fetched only after an explicit Reveal click, so it is never
 * part of the page payload. Hiding it also drops the value from component state.
 */
function SecretKeyRow({ projectId, bucketId }: { projectId: string; bucketId: string }) {
  const { toast } = useToast();
  const [secret, setSecret] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  async function load(): Promise<string | null> {
    if (secret) return secret;
    setLoading(true);
    try {
      const result = await revealProjectStorageBucketSecret(projectId, bucketId);
      setSecret(result.secretKey);
      return result.secretKey;
    } catch (cause) {
      toast.error("Gagal menampilkan kunci rahasia", getError(cause));
      return null;
    } finally {
      setLoading(false);
    }
  }

  async function toggle() {
    if (visible) {
      setVisible(false);
      setSecret(null);
      setCopied(false);
      return;
    }
    const value = await load();
    if (value !== null) setVisible(true);
  }

  async function copySecret() {
    const value = await load();
    if (value === null || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      toast.success("Kunci rahasia disalin", "Simpan di tempat yang aman.");
    });
  }

  return (
    <div className={credentialRowClass}>
      <span className="flex items-center gap-[8px] text-[11.5px] font-normal text-ink-muted">
        Secret key
        {copied ? (
          <span className="text-[11px] font-medium text-accent" role="status">
            Tersalin
          </span>
        ) : null}
      </span>
      <div className="flex min-w-0 items-start gap-[10px]">
        <span className={credentialValueClass} aria-live="polite">
          {loading ? (
            <span className="text-[12.5px] text-ink-muted">
              <Loader2
                className="mr-[6px] inline h-3.5 w-3.5 animate-spin"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              Memuat…
            </span>
          ) : visible && secret ? (
            secret
          ) : secret ? (
            "••••••••••••••••"
          ) : (
            <span className="text-[12.5px] text-ink-muted">Tersembunyi</span>
          )}
        </span>
      </div>
      <div className="mt-[8px] flex flex-wrap gap-[8px] [@media(max-width:400px)]:w-full">
        <button
          type="button"
          className={credentialActionClass}
          onClick={() => void toggle()}
          disabled={loading}
          aria-label={visible ? "Sembunyikan secret key" : "Tampilkan secret key"}
        >
          {visible ? (
            <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          )}
          {visible ? "Sembunyikan" : "Tampilkan"}
        </button>
        <button
          type="button"
          className={credentialActionClass}
          onClick={() => void copySecret()}
          disabled={loading}
          aria-label="Salin secret key"
        >
          {copied ? (
            <Check className="h-4 w-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Copy className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          )}
          {copied ? "Tersalin" : "Salin"}
        </button>
      </div>
    </div>
  );
}

function BucketCard({
  bucket,
  canManage,
  busy,
  onDelete,
}: {
  bucket: StorageBucketSummary;
  canManage: boolean;
  busy: boolean;
  onDelete: (bucket: StorageBucketSummary) => void;
}) {
  const ready = bucket.status === "ready" && bucket.healthy;
  const url = bucketUrl(bucket);
  const publicUrl = `${url}/your-object-key`;
  const sdkExample = `import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

const s3 = new S3Client({
  endpoint: "${endpointBase(bucket.endpoint)}",
  region: "auto",
  forcePathStyle: true, // path-style: /<bucket>/<key>
  credentials: {
    accessKeyId: "${bucket.accessKey}",
    secretAccessKey: "YOUR_SECRET_KEY", // tampilkan di atas
  },
});

await s3.send(new PutObjectCommand({
  Bucket: "${bucket.objectName}",
  Key: "hello.txt",
  Body: "Hello from S3",
}));
${bucket.public ? `// Bucket publik mengizinkan baca anonim:\n// ${publicUrl}\n` : ""}`;

  return (
    <article className="flex min-w-0 flex-col rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] px-[16px] py-[14px] [transition:border-color_150ms] hover:border-[#3e443e]">
      <div className="flex flex-wrap items-center justify-between gap-[12px]">
        <div className="flex min-w-0 items-center gap-[10px]">
          <div
            className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control bg-[var(--color-surface-raised)]"
            aria-hidden="true"
          >
            <HardDrive className="h-4 w-4 text-accent" strokeWidth={1.5} />
          </div>
          <div className="min-w-0">
            <h3 className="m-0 truncate text-[14px] font-medium text-ink">{bucket.name}</h3>
            <span className="mt-[2px] inline-flex items-center gap-[4px] font-mono text-[11.5px] text-ink-muted">
              {bucket.objectName}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-[14px]">
          <span className="inline-flex items-center gap-[6px] text-[11.5px] text-ink-muted">
            {bucket.public ? (
              <Globe className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <Lock className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            )}
            {bucket.public ? "Publik" : "Privat"}
          </span>
          <span
            className={`inline-flex items-center gap-[6px] text-[11.5px] font-medium ${ready ? "text-accent" : "text-[var(--color-warning)]"}`}
          >
            <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
            {STATUS_LABELS[bucket.status]}
          </span>
          {bucket.healthy ? null : (
            <span className="inline-flex items-center gap-[6px] text-[11.5px] font-medium text-[var(--color-danger)]">
              <span className="h-[6px] w-[6px] rounded-full bg-current" aria-hidden="true" />
              Tidak tersedia
            </span>
          )}
          {canManage ? (
            <button
              type="button"
              className={serviceDeleteButtonClass}
              onClick={() => onDelete(bucket)}
              disabled={busy}
              title={`Hapus ${bucket.name}`}
              aria-label={`Hapus ${bucket.name}`}
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-[12px] flex flex-wrap items-center gap-[16px] border-t border-[var(--color-border)] pt-[10px] text-[11.5px] text-ink-muted">
        <div className="flex min-w-[150px] flex-col">
          <span className="mb-[4px] text-[11.5px] text-ink-muted">Storage terpakai</span>
          <span className="font-mono text-[12.5px] tabular-nums text-ink-console">
            {usageLabel(bucket)}
          </span>
          <div className="mt-[6px] h-[3px] w-full overflow-hidden rounded-full bg-[var(--color-surface-raised)]">
            <div
              className="h-full rounded-full bg-accent [transition:width_300ms_ease]"
              style={{
                width: `${
                  bucket.quotaMb > 0
                    ? Math.min(100, Math.round(((bucket.usageMb ?? 0) / bucket.quotaMb) * 100))
                    : 0
                }%`,
              }}
            />
          </div>
        </div>
        <div className="flex min-w-[150px] flex-col">
          <span className="mb-[4px] text-[11.5px] text-ink-muted">Dibuat</span>
          <span className="text-[12.5px] tabular-nums text-ink-console">
            {formatDateTime(bucket.createdAt)}
          </span>
        </div>
      </div>

      <div className="mt-[16px] flex flex-col overflow-hidden rounded-card border border-[var(--color-border)] bg-[var(--color-console)]">
        <CopyValue label="Endpoint URL" value={url} />
        <CopyValue label="Access key" value={bucket.accessKey} />
        {canManage ? (
          <SecretKeyRow projectId={bucket.projectId} bucketId={bucket.id} />
        ) : (
          <div className={credentialRowClass}>
            <span className="flex items-center gap-[8px] text-[11.5px] font-normal text-ink-muted">
              Secret key
            </span>
            <div className="flex min-w-0 items-start gap-[10px]">
              <span className="min-w-0 text-[12px] leading-[1.5] text-ink-muted">
                Hanya owner atau admin
              </span>
            </div>
          </div>
        )}
      </div>

      <p className="mt-[8px] mb-0 text-[11px] leading-[1.5] text-ink-muted">
        Secret key disimpan terenkripsi dan bisa ditampilkan kapan saja oleh owner atau admin.
      </p>

      <details className="mt-[12px]">
        <summary className="w-fit text-[12px] text-ink-muted hover:text-ink-console">
          Contoh AWS SDK (JavaScript)
        </summary>
        <pre className="mt-[8px] overflow-x-auto rounded-control border border-[var(--color-border)] bg-[var(--color-console)] p-[12px] font-mono text-[11px] leading-[1.6] text-ink-console">
          {sdkExample}
        </pre>
      </details>
    </article>
  );
}

const EMPTY_FORM = {
  name: "",
  public: false,
  quotaMb: String(MAX_QUOTA_MB),
};

export function StoragePanel({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StorageBucketSummary | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);
  const [actionError, setActionError] = useState("");

  const panel = useResource(
    useCallback(async () => getProjectStorage(projectId), [projectId]),
    [projectId],
  );
  const buckets = panel.data?.buckets ?? [];
  const endpoint = panel.data?.endpoint ?? "";
  const atLimit = buckets.length >= QUOTAS.bucketsPerProject;
  const nameValid = BUCKET_NAME_PATTERN.test(form.name.trim());
  const duplicateName = buckets.some((bucket) => bucket.name === form.name.trim());

  function update<K extends keyof typeof EMPTY_FORM>(key: K, value: (typeof EMPTY_FORM)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!nameValid || duplicateName) return;

    setBusy(true);
    setActionError("");
    try {
      const created = await createProjectStorageBucket(projectId, {
        name: form.name.trim(),
        public: form.public,
        quotaMb: Number(form.quotaMb),
      });
      setForm(EMPTY_FORM);
      setModalOpen(false);
      toast.success("Bucket dibuat", `"${created.name}" sedang disiapkan.`);
      await panel.refresh();
    } catch (cause) {
      const message = getError(cause);
      setActionError(message);
      toast.error("Gagal membuat Bucket", message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deleteTarget) return;

    setBusy(true);
    setActionError("");
    try {
      await deleteProjectStorageBucket(projectId, deleteTarget.id, deleteConfirm);
      toast.success("Bucket dihapus", `"${deleteTarget.name}" beserta seluruh objeknya dihapus.`);
      setDeleteTarget(null);
      setDeleteConfirm("");
      await panel.refresh();
    } catch (cause) {
      const message = getError(cause);
      setActionError(message);
      toast.error("Gagal menghapus Bucket", message);
    } finally {
      setBusy(false);
    }
  }

  if (panel.loading) {
    return (
      <div className="space-y-[16px]">
        <div
          className="min-h-[120px] rounded-card border border-[var(--color-border)] bg-[var(--color-surface)] p-[16px]"
          aria-hidden="true"
        >
          <div className="mb-4 h-5 w-48 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          <div className="grid grid-cols-1 gap-4">
            <div className="h-12 animate-pulse rounded bg-[var(--color-surface-raised)]" />
            <div className="h-12 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-[16px]">
      <div className="flex flex-wrap items-center justify-between gap-[12px]">
        <div>
          <h2 className="m-0 text-[14px] font-medium text-ink">Object Storage</h2>
          <p className="mt-[2px] mb-0 text-[12px] tabular-nums text-ink-muted">
            {buckets.length} dari {QUOTAS.bucketsPerProject} Bucket di Project ini
            {endpoint ? (
              <>
                {" · "}S3 endpoint <span className="font-mono text-[11.5px]">{endpoint}</span>
              </>
            ) : (
              ""
            )}
          </p>
        </div>

        {canManage ? (
          <button
            type="button"
            className="supabase-btn-green"
            onClick={() => {
              setActionError("");
              setForm(EMPTY_FORM);
              setModalOpen(true);
            }}
            disabled={atLimit || busy}
            title={atLimit ? `Kuota ${QUOTAS.bucketsPerProject} Bucket tercapai` : undefined}
          >
            <Plus className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Bucket baru</span>
          </button>
        ) : null}
      </div>

      {!modalOpen && !deleteTarget && (panel.error || actionError) ? (
        <div
          className="rounded-card border border-[rgba(239,95,107,0.35)] bg-[rgba(239,95,107,0.08)] px-[14px] py-[12px] text-[13px] text-[#ffb9c2]"
          role="alert"
        >
          <span>{panel.error || actionError}</span>
          {panel.error ? (
            <span className="mt-[4px] block text-[12px] text-ink-muted">Coba lagi.</span>
          ) : null}
        </div>
      ) : null}

      {buckets.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-[var(--color-border)] px-[24px] py-[56px] text-center">
          <div
            className="flex h-[44px] w-[44px] items-center justify-center rounded-control border border-[var(--color-border)] bg-[var(--color-surface-raised)]"
            aria-hidden="true"
          >
            <HardDrive className="h-6 w-6 text-ink-muted" strokeWidth={1.5} />
          </div>
          <h3 className="mt-[12px] mb-0 text-[14px] font-medium text-ink">Belum ada Bucket</h3>
          <p className="mt-[4px] mb-[20px] max-w-[460px] text-[12.5px] leading-[1.5] text-ink-muted">
            Buat Bucket yang kompatibel S3 untuk unggahan, Backup, atau aset statis. Service di
            Project ini menjangkaunya lewat jaringan Storage privat.
          </p>
          {canManage ? (
            <button
              type="button"
              className="supabase-btn-green"
              onClick={() => {
                setActionError("");
                setModalOpen(true);
              }}
              disabled={atLimit}
            >
              <Plus className="mr-[6px] h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <span>Buat Bucket pertama</span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-[12px]">
          {buckets.map((bucket) => (
            <BucketCard
              key={bucket.id}
              bucket={bucket}
              canManage={canManage}
              busy={busy}
              onDelete={(target) => {
                setActionError("");
                setDeleteTarget(target);
                setDeleteConfirm("");
              }}
            />
          ))}
        </div>
      )}

      {/* Modal: Create Bucket */}
      {modalOpen ? (
        <ModalDialog
          labelledBy="create-bucket-title"
          onClose={() => setModalOpen(false)}
          className={modalChromeClass}
        >
          <div className="flex items-center justify-between border-b border-[var(--color-border)] px-[20px] py-[16px]">
            <h2 id="create-bucket-title" className="m-0 text-[15px] font-medium text-ink">
              Bucket baru
            </h2>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setModalOpen(false)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <form onSubmit={submit}>
            <div className="space-y-[16px] p-[20px]">
              <p className="m-0 text-[12.5px] leading-[1.5] text-ink-muted">
                Bucket kompatibel S3 di node Storage platform, dengan access key sendiri dan akses
                baca anonim opsional.
              </p>

              <div>
                <label htmlFor="bucket-name-input" className={fieldLabelClass}>
                  Nama Bucket
                </label>
                <input
                  id="bucket-name-input"
                  value={form.name}
                  minLength={3}
                  maxLength={63}
                  pattern="[a-z0-9][a-z0-9-]{1,61}[a-z0-9]"
                  required
                  placeholder="mis. user-uploads"
                  onChange={(event) => update("name", event.target.value)}
                  className={`${inputClass} font-mono text-[12px]`}
                  autoFocus
                />
                <p className="mt-[6px] mb-0 text-[11.5px] leading-[1.5] text-ink-muted">
                  3–63 huruf kecil, angka, atau tanda hubung; tidak boleh diawali atau diakhiri
                  tanda hubung.
                </p>
              </div>

              <div>
                <label htmlFor="bucket-quota-input" className={fieldLabelClass}>
                  Kuota storage
                </label>
                <select
                  id="bucket-quota-input"
                  value={form.quotaMb}
                  onChange={(event) => update("quotaMb", event.target.value)}
                  className={inputClass}
                >
                  {QUOTA_CHOICES.map((quota) => (
                    <option key={quota} value={quota}>
                      {quota} MB
                    </option>
                  ))}
                </select>
                <p className="mt-[6px] mb-0 text-[11.5px] leading-[1.5] text-ink-muted">
                  Maksimum {MAX_QUOTA_MB} MB per Bucket di paket ini.
                </p>
              </div>

              <label className="flex! items-start gap-[10px] text-[12.5px]! font-normal! text-ink-console!">
                <input
                  type="checkbox"
                  checked={form.public}
                  onChange={(event) => update("public", event.target.checked)}
                  className="mt-[2px] h-3.5 w-3.5 accent-[var(--color-accent)]"
                />
                <span>
                  <span className="block font-medium text-ink">Bucket publik</span>
                  <span className="block text-[11.5px] leading-[1.5] text-ink-muted">
                    Izinkan akses baca anonim ke objek.
                  </span>
                </span>
              </label>

              {actionError ? (
                <p className="m-0 text-[11.5px] text-[#ff8a93]" role="alert">
                  <AlertTriangle
                    className="mr-[4px] inline h-3 w-3"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  {actionError}
                </p>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-[8px] border-t border-[var(--color-border)] px-[20px] py-[14px]">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setModalOpen(false)}
                disabled={busy}
              >
                Batal
              </button>
              <button
                type="submit"
                className="supabase-btn-green"
                disabled={busy || !nameValid || duplicateName}
              >
                {busy ? (
                  <>
                    <Loader2
                      className="mr-[6px] h-3.5 w-3.5 animate-spin"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    Membuat…
                  </>
                ) : (
                  "Buat Bucket"
                )}
              </button>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Modal: Delete Bucket Confirmation */}
      {deleteTarget ? (
        <ModalDialog
          labelledBy="delete-bucket-title"
          onClose={() => setDeleteTarget(null)}
          className={modalChromeClass}
        >
          <div className="flex items-center justify-between border-b border-[var(--color-border)] px-[20px] py-[16px]">
            <div className="flex items-center gap-[8px] text-[var(--color-danger)]">
              <AlertTriangle className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <h2 id="delete-bucket-title" className="m-0 text-[15px] font-medium">
                Hapus Bucket
              </h2>
            </div>
            <button
              type="button"
              className={modalCloseClass}
              onClick={() => setDeleteTarget(null)}
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <form onSubmit={handleDelete}>
            <div className="space-y-[16px] p-[20px]">
              <p className="m-0 text-[12.5px] leading-[1.5] text-ink-muted">
                Menghapus permanen{" "}
                <strong className="font-medium text-ink">{deleteTarget.name}</strong> dan seluruh
                objek di dalamnya. Tindakan ini tidak bisa dibatalkan.
              </p>
              <div>
                <label htmlFor="delete-bucket-confirm-input" className={fieldLabelClass}>
                  Ketik <strong className="font-medium text-ink">{deleteTarget.name}</strong> untuk
                  konfirmasi
                </label>
                <input
                  id="delete-bucket-confirm-input"
                  value={deleteConfirm}
                  onChange={(event) => setDeleteConfirm(event.target.value)}
                  placeholder={deleteTarget.name}
                  autoComplete="off"
                  className={`${inputClass} focus:border-[var(--color-danger)]`}
                  autoFocus
                />
              </div>

              {actionError ? (
                <p className="m-0 text-[11.5px] text-[#ff8a93]" role="alert">
                  <AlertTriangle
                    className="mr-[4px] inline h-3 w-3"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  {actionError}
                </p>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-[8px] border-t border-[var(--color-border)] px-[20px] py-[14px]">
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setDeleteTarget(null)}
                disabled={busy}
              >
                Batal
              </button>
              <button
                type="submit"
                className={dangerButtonClass}
                disabled={busy || deleteConfirm !== deleteTarget.name}
              >
                {busy ? "Menghapus…" : "Hapus Bucket"}
              </button>
            </div>
          </form>
        </ModalDialog>
      ) : null}
    </div>
  );
}
