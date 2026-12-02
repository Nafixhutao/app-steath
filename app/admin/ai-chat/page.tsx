import type { CSSProperties } from "react";
import { headers } from "next/headers";
import { getSession } from "@/lib/auth";
import { AdminAiChat } from "./admin-ai-chat";

/**
 * TuffUI's dark theme tokens, scoped to this screen so the console palette is
 * untouched. Values are copied from the TuffUI theme registry.
 */
const tuffuiTheme = {
  "--background": "#0c0c0c",
  "--foreground": "#f5f5f5",
  "--muted-foreground": "#98989b",
  "--surface": "#191919",
  "--surface-inset": "#101010",
  "--surface-raised": "#252525",
  "--border": "#ffffff0f",
  "--ring": "#0a84ff",
  "--brand": "#0a84ff",
  "--brand-foreground": "#ffffff",
  "--positive": "#30d158",
  "--negative": "#ff453a",
  "--warning": "#ff9f0a",
  "--button": "linear-gradient(0deg, #fff 0%, #ababab 100%)",
  "--button-hover": "linear-gradient(0deg, #fff 0%, #c2c2c2 100%)",
  "--button-foreground": "#111111",
  "--button-edge": "rgba(255, 255, 255, 0.5)",
  "--button-shadow": "0 2px 2px 0 rgba(0, 0, 0, 0.1)",
  "--button-secondary": "linear-gradient(180deg, #1d1d1d 0%, #262626 100%)",
  "--button-secondary-hover": "linear-gradient(180deg, #242424 0%, #2d2d2d 100%)",
  "--color-background": "var(--background)",
  "--color-foreground": "var(--foreground)",
  "--color-muted-foreground": "var(--muted-foreground)",
  "--color-surface": "var(--surface)",
  "--color-surface-inset": "var(--surface-inset)",
  "--color-surface-raised": "var(--surface-raised)",
  "--color-border": "var(--border)",
  "--color-ring": "var(--ring)",
  "--color-brand": "var(--brand)",
  "--color-brand-foreground": "var(--brand-foreground)",
  "--color-positive": "var(--positive)",
  "--color-negative": "var(--negative)",
  "--color-warning": "var(--warning)",
} as CSSProperties;

/**
 * TuffUI AI Chat screen for the Platform Admin console.
 *
 * Access is enforced by `app/admin/layout.tsx`: a tenant is redirected to the
 * dashboard and an anonymous visitor to the landing page before this renders.
 * This page only composes; it does not add a second auth path.
 */
export default async function AdminAiChatPage() {
  const session = await getSession(await headers());
  const name = session?.user?.name?.trim() || session?.user?.email?.split("@")[0] || "Admin";

  return (
    <div data-ai-chat style={tuffuiTheme}>
      <AdminAiChat userName={name} />
    </div>
  );
}
