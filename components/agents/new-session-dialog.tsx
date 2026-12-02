"use client";

import { useState } from "react";
import { GitBranch } from "lucide-react";
import { SupabaseModal } from "@/components/supabase-modal";
import { secondaryButtonClass } from "@/components/ui-classes";

export type NewSessionInput = {
  title: string;
  repoUrl: string;
  baseRef: string;
  model?: string;
};

export function NewSessionDialog({
  onClose,
  onCreate,
  busy,
  error,
}: {
  onClose: () => void;
  onCreate: (input: NewSessionInput) => void;
  busy: boolean;
  error: string | null;
}) {
  const [repoUrl, setRepoUrl] = useState("");
  const [baseRef, setBaseRef] = useState("main");
  const [title, setTitle] = useState("");
  const [model, setModel] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const url = repoUrl.trim();
    if (!/^https:\/\/[^\s]+\/[^\s]+$/.test(url)) {
      setLocalError("Masukkan clone URL HTTPS publik, mis. https://github.com/user/repo.git");
      return;
    }
    setLocalError(null);
    onCreate({
      repoUrl: url,
      baseRef: baseRef.trim() || "main",
      title: title.trim(),
      model: model.trim() || undefined,
    });
  };

  return (
    <SupabaseModal title="Sesi AI Agent baru" onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="supabase-modal-body">
          <p className="mb-4 text-[13px] text-ink-muted">
            Setiap sesi mendapat worktree Git sendiri, jadi beberapa agent bisa bekerja pada
            repository yang sama tanpa saling menimpa file.
          </p>

          <div className="mb-4">
            <label
              htmlFor="agent-repo"
              className="mb-[6px] block text-[13px] font-medium text-ink-console"
            >
              Repository URL
            </label>
            <input
              id="agent-repo"
              type="url"
              required
              autoFocus
              spellCheck={false}
              placeholder="https://github.com/user/repo.git"
              value={repoUrl}
              onChange={(event) => setRepoUrl(event.target.value)}
              className="supabase-modal-input h-[38px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-console)] px-[12px] py-0 font-mono text-[12px] text-ink outline-none transition-colors focus:border-[var(--color-accent)]"
            />
            <p className="mt-[4px] text-[12px] text-ink-muted">
              Repository harus publik (HTTPS). Clone dan fetch berjalan di node, bukan di browser.
            </p>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-[12px] [@media(max-width:520px)]:grid-cols-1">
            <div>
              <label
                htmlFor="agent-base"
                className="mb-[6px] block text-[13px] font-medium text-ink-console"
              >
                Base branch
              </label>
              <div className="relative">
                <GitBranch
                  className="pointer-events-none absolute left-[10px] top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
                <input
                  id="agent-base"
                  type="text"
                  value={baseRef}
                  onChange={(event) => setBaseRef(event.target.value)}
                  className="supabase-modal-input h-[38px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-console)] py-0 pl-[30px] pr-[12px] font-mono text-[12px] text-ink outline-none transition-colors focus:border-[var(--color-accent)]"
                />
              </div>
            </div>
            <div>
              <label
                htmlFor="agent-model"
                className="mb-[6px] block text-[13px] font-medium text-ink-console"
              >
                Model <span className="font-normal text-ink-muted">(opsional)</span>
              </label>
              <input
                id="agent-model"
                type="text"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="default runtime"
                className="supabase-modal-input h-[38px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-console)] px-[12px] py-0 font-mono text-[12px] text-ink outline-none transition-colors focus:border-[var(--color-accent)]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="agent-title"
              className="mb-[6px] block text-[13px] font-medium text-ink-console"
            >
              Nama sesi <span className="font-normal text-ink-muted">(opsional)</span>
            </label>
            <input
              id="agent-title"
              type="text"
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="mis. Perbaiki validasi checkout"
              className="supabase-modal-input h-[38px] w-full rounded-control border border-[var(--color-border)] bg-[var(--color-console)] px-[12px] py-0 text-ink outline-none transition-colors focus:border-[var(--color-accent)]"
            />
          </div>

          {(localError || error) && (
            <p className="mt-3 text-[12px] text-[var(--color-danger)]">{localError ?? error}</p>
          )}
        </div>

        <div className="supabase-modal-footer">
          <button type="button" className={secondaryButtonClass} onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" className="supabase-btn-green" disabled={busy}>
            {busy ? "Menyiapkan…" : "Mulai sesi"}
          </button>
        </div>
      </form>
    </SupabaseModal>
  );
}
