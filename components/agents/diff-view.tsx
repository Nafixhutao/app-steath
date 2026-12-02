"use client";

import { RefreshCw } from "lucide-react";
import type { AgentDiff } from "@/lib/ai-agent/types";
import { Spinner } from "@/components/ui/loader";

export function DiffView({
  diff,
  loading,
  error,
  onRefresh,
}: {
  diff: AgentDiff | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-[10px] border-b border-[var(--color-border)] px-[18px] py-[10px]">
        <span className="text-[12px] text-ink-muted">
          {diff ? (
            <>
              <code className="font-mono text-ink-console">{diff.branch}</code> ·{" "}
              {diff.files.length} file berubah
            </>
          ) : (
            "Perubahan worktree"
          )}
        </span>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="ml-auto inline-flex h-[28px] items-center gap-[6px] rounded-control border border-[var(--color-border)] bg-[var(--color-surface)] px-[10px] text-[12px] text-ink-muted transition-colors hover:text-ink-console disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            strokeWidth={1.6}
            aria-hidden="true"
          />
          Muat ulang
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !diff ? (
          <div className="flex items-center justify-center py-[48px]">
            <Spinner label="Memuat diff" showLabel />
          </div>
        ) : error ? (
          <p className="px-[18px] py-[24px] text-[13px] text-[#ff9aa2]">{error}</p>
        ) : !diff || (!diff.patch && diff.files.length === 0) ? (
          <div className="px-[18px] py-[48px] text-center">
            <p className="m-0 text-[13px] text-ink-console">Belum ada perubahan.</p>
            <p className="mt-[4px] text-[12px] text-ink-muted">
              Minta agent mengedit file, lalu diff akan muncul di sini.
            </p>
          </div>
        ) : (
          <>
            {diff.stat ? (
              <pre className="m-0 whitespace-pre-wrap border-b border-[var(--color-border)] bg-[var(--color-surface)] px-[18px] py-[10px] font-mono text-[11.5px] leading-5 text-ink-muted">
                {diff.stat}
              </pre>
            ) : null}
            <div className="px-[18px] py-[12px]">
              {diff.files.length > 0 ? (
                <div className="mb-[12px] flex flex-wrap gap-[6px]">
                  {diff.files.map((file) => (
                    <code
                      key={file}
                      className="rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-[8px] py-[2px] font-mono text-[11px] text-ink-muted"
                    >
                      {file}
                    </code>
                  ))}
                </div>
              ) : null}
              <pre className="m-0 overflow-x-auto rounded-card border border-[var(--color-border)] bg-[var(--color-console)] p-0 font-mono text-[11.5px] leading-5">
                {diff.patch.split("\n").map((line, index) => (
                  <div
                    key={index}
                    className={[
                      "whitespace-pre px-[12px]",
                      line.startsWith("+++") || line.startsWith("---")
                        ? "text-ink-muted"
                        : line.startsWith("@@")
                          ? "bg-[rgba(90,150,255,0.08)] text-[#9cc4ff]"
                          : line.startsWith("+")
                            ? "bg-[rgba(90,220,140,0.07)] text-[#9fe7b8]"
                            : line.startsWith("-")
                              ? "bg-[rgba(255,100,100,0.07)] text-[#ff9aa2]"
                              : "text-ink-muted",
                    ].join(" ")}
                  >
                    {line || " "}
                  </div>
                ))}
              </pre>
              {diff.truncated ? (
                <p className="mt-[8px] text-[12px] text-ink-muted">
                  Diff dipotong oleh runtime karena terlalu besar.
                </p>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
