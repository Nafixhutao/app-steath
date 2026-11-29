"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  Boxes,
  Database,
  Container,
  Archive,
  Globe,
  Gauge,
  Users,
  Settings,
  Building,
  Plus,
  X,
} from "lucide-react";
import { useActiveOrganization } from "@/lib/auth-client";
import { listProjects, type ProjectSummary } from "@/lib/projects-client";
import { useResource } from "@/lib/resource";

interface CommandItem {
  id: string;
  title: string;
  category: "Navigasi" | "Project" | "Aksi";
  icon: React.ReactNode;
  subtitle?: string;
  onSelect: () => void;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const { data: activeOrg } = useActiveOrganization();

  const projects = useResource(() => listProjects(), [activeOrg?.id], {
    enabled: open && Boolean(activeOrg?.id),
  });
  const projectList: ProjectSummary[] = useMemo(() => projects.data ?? [], [projects.data]);

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [open]);

  const handleClose = useCallback(() => {
    setQuery("");
    setSelectedIndex(0);
    onClose();
  }, [onClose]);

  const allCommands = useMemo<CommandItem[]>(() => {
    const iconClass = "h-4 w-4 text-ink-muted";
    const navigate = (href: string) => () => {
      router.push(href);
      onClose();
    };
    const list: CommandItem[] = [
      {
        id: "nav-projects",
        title: "Project",
        category: "Navigasi",
        subtitle: "Lihat semua Project di Organization ini",
        icon: <Boxes className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/projects"),
      },
      {
        id: "nav-orgs",
        title: "Organization",
        category: "Navigasi",
        subtitle: "Pilih atau kelola Organization",
        icon: <Building className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/organizations"),
      },
      {
        id: "nav-databases",
        title: "Database",
        category: "Navigasi",
        subtitle: "Kelola Database di Project",
        icon: <Database className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/databases"),
      },
      {
        id: "nav-services",
        title: "Service",
        category: "Navigasi",
        subtitle: "Lihat Service dan worker",
        icon: <Container className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/services"),
      },
      {
        id: "nav-backups",
        title: "Backup",
        category: "Navigasi",
        subtitle: "Backup Volume dan Database",
        icon: <Archive className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/backups"),
      },
      {
        id: "nav-domains",
        title: "Domain",
        category: "Navigasi",
        subtitle: "Domain kustom dan sertifikat SSL",
        icon: <Globe className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/domains"),
      },
      {
        id: "nav-usage",
        title: "Penggunaan",
        category: "Navigasi",
        subtitle: "Konsumsi resource dan kuota",
        icon: <Gauge className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/usage"),
      },
      {
        id: "nav-members",
        title: "Tim",
        category: "Navigasi",
        subtitle: "Kelola Member dan Role",
        icon: <Users className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/members"),
      },
      {
        id: "nav-settings",
        title: "Pengaturan Organization",
        category: "Navigasi",
        subtitle: "Nama, slug, dan konfigurasi umum",
        icon: <Settings className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/settings"),
      },
      {
        id: "action-new-project",
        title: "Project baru",
        category: "Aksi",
        subtitle: "Buat Project baru di Organization ini",
        icon: <Plus className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/projects"),
      },
      {
        id: "action-new-org",
        title: "Organization baru",
        category: "Aksi",
        subtitle: "Siapkan Organization terpisah",
        icon: <Plus className={iconClass} strokeWidth={1.5} />,
        onSelect: navigate("/dashboard/organizations"),
      },
    ];

    for (const p of projectList) {
      list.push({
        id: `project-${p.id}`,
        title: p.name,
        category: "Project",
        subtitle: `${p.slug} · ${p.serviceCount} Service, ${p.databaseCount} Database`,
        icon: <Boxes className={iconClass} strokeWidth={1.5} />,
        onSelect: () => {
          router.push(`/dashboard/projects/${p.id}`);
          onClose();
        },
      });
    }

    return list;
  }, [onClose, projectList, router]);

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allCommands;
    return allCommands.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.subtitle && c.subtitle.toLowerCase().includes(q)) ||
        c.category.toLowerCase().includes(q),
    );
  }, [allCommands, query]);

  const stateRef = useRef({ filteredCommands, selectedIndex, handleClose });
  useEffect(() => {
    stateRef.current = { filteredCommands, selectedIndex, handleClose };
  });

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(e: KeyboardEvent) {
      const { filteredCommands: cmds, selectedIndex: idx, handleClose: close } = stateRef.current;
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % Math.max(1, cmds.length));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 < 0 ? Math.max(0, cmds.length - 1) : prev - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const selected = cmds[idx];
        if (selected) selected.onSelect();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center bg-[rgba(0,0,0,0.6)] px-[16px] pb-[16px] pt-[12vh] animate-[commandFadeIn_120ms_ease]"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        className="w-full max-w-[560px] overflow-hidden rounded-card-lg border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[0_24px_60px_rgba(0,0,0,0.55)] animate-[commandSlideIn_150ms_cubic-bezier(0.16,1,0.3,1)]"
        role="dialog"
        aria-modal="true"
        aria-label="Pencarian perintah"
      >
        <div className="flex items-center gap-[10px] border-b border-[var(--color-border)] px-[16px] py-[13px]">
          <Search
            className="h-4 w-4 flex-shrink-0 text-ink-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Cari Project, Service, Database, atau halaman…"
            className="flex-1 border-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-muted"
            autoComplete="off"
            spellCheck="false"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSelectedIndex(0);
              }}
              className="flex cursor-pointer border-0 bg-transparent p-[2px] text-ink-muted hover:text-ink"
              aria-label="Hapus pencarian"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          ) : null}
          <kbd className="rounded-control-sm border border-[var(--color-border)] bg-[var(--color-console)] px-[6px] py-[2px] text-[10px] text-ink-muted">
            ESC
          </kbd>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-[6px]" role="listbox">
          {filteredCommands.length === 0 ? (
            <div className="px-[20px] py-[36px] text-center">
              <p className="text-[13px] text-ink-console">Tidak ada hasil untuk “{query}”</p>
              <p className="mt-[4px] text-[12px] text-ink-muted">
                Coba cari Project, Service, Database, atau pengaturan Tim.
              </p>
            </div>
          ) : (
            filteredCommands.map((command, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <div
                  key={command.id}
                  role="option"
                  aria-selected={isSelected}
                  className={`flex cursor-pointer select-none items-center gap-[10px] rounded-control px-[10px] py-[8px] transition-colors ${isSelected ? "bg-[rgba(255,255,255,0.06)]" : ""}`}
                  onClick={command.onSelect}
                  onMouseEnter={() => setSelectedIndex(idx)}
                >
                  <div className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-control border border-[var(--color-border)] bg-[var(--color-console)]">
                    {command.icon}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[13.5px] font-medium text-ink">{command.title}</span>
                    {command.subtitle && (
                      <span className="truncate text-[11.5px] text-ink-muted">
                        {command.subtitle}
                      </span>
                    )}
                  </div>
                  <span className="rounded-control-sm border border-[var(--color-border)] px-[6px] py-[2px] text-[10.5px] text-ink-muted">
                    {command.category}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center gap-[16px] border-t border-[var(--color-border)] bg-[var(--color-console)] px-[16px] py-[9px] text-[11.5px] text-ink-muted">
          <span className="flex items-center gap-[5px]">
            <kbd className="rounded-[4px] border border-[var(--color-border)] bg-[var(--color-surface)] px-[4px] py-[1px] text-[9.5px]">
              &uarr;&darr;
            </kbd>{" "}
            Navigasi
          </span>
          <span className="flex items-center gap-[5px]">
            <kbd className="rounded-[4px] border border-[var(--color-border)] bg-[var(--color-surface)] px-[4px] py-[1px] text-[9.5px]">
              &crarr;
            </kbd>{" "}
            Pilih
          </span>
          <span className="flex items-center gap-[5px]">
            <kbd className="rounded-[4px] border border-[var(--color-border)] bg-[var(--color-surface)] px-[4px] py-[1px] text-[9.5px]">
              ESC
            </kbd>{" "}
            Tutup
          </span>
        </div>
      </div>
    </div>
  );
}
