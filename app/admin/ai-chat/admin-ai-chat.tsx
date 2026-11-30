"use client";

import { useState } from "react";
import { AIChat, type AIChatData } from "@/components/ai-chat";
import type { Conversation } from "@/components/ui/conversation-list";
import type { ThreadMessage } from "@/components/ui/chat-thread";

const CONVERSATIONS: Conversation[] = [
  {
    id: "deploy-failures",
    title: "Deploy failures this week",
    updatedAt: "2026-11-30T08:42:00.000Z",
  },
];

const STARTERS = [
  {
    id: "failed-deploys",
    title: "Which deployments failed?",
    hint: "Last 24 hours, with the failing step",
    prompt: "Which deployments failed in the last 24 hours?",
  },
  {
    id: "open-incidents",
    title: "Any open incidents?",
    hint: "Current severity and affected services",
    prompt: "Are there any open incidents right now?",
  },
  {
    id: "infra-health",
    title: "How is the platform doing?",
    hint: "CPU, memory, PostgreSQL and Redis",
    prompt: "How are CPU, memory, PostgreSQL and Redis doing?",
  },
  {
    id: "security-findings",
    title: "Review scan findings",
    hint: "Anything urgent to act on",
    prompt: "Any urgent security findings?",
  },
];

const FOLLOW_UPS = [
  { id: "build-logs", title: "Show the failing build logs" },
  { id: "open-runs", title: "Open Agent Runs" },
];

const CONTEXT = {
  limit: 128_000,
  segments: [
    { id: "system", label: "System", tokens: 1_800 },
    { id: "tools", label: "Tools", tokens: 6_200, detail: "12 tools" },
    { id: "history", label: "History", tokens: 12_400 },
  ],
};

const INITIAL_MESSAGES: ThreadMessage[] = [
  {
    id: "m1",
    role: "user",
    at: "2026-11-30T08:38:00.000Z",
    content: "Which deployments failed in the last 24 hours?",
  },
  {
    id: "m2",
    role: "assistant",
    at: "2026-11-30T08:38:20.000Z",
    content: (
      <div className="space-y-2">
        <p className="m-0">Two deployments failed in the last 24 hours:</p>
        <ul className="m-0 list-disc space-y-1 pl-5">
          <li>
            <span className="font-medium">api-gateway</span> — the build exited 1 because{" "}
            <code className="rounded bg-[var(--color-surface)] px-1 font-mono text-[12px]">
              DATABASE_URL
            </code>{" "}
            is missing from the Service environment.
          </li>
          <li>
            <span className="font-medium">docs-site</span> — the health check timed out after 90
            seconds, so the Agent kept the previous revision live.
          </li>
        </ul>
        <p className="m-0 text-muted-foreground">
          Both runs are listed in Agent Runs. Nothing was rolled back automatically.
        </p>
      </div>
    ),
  },
];

export function AdminAiChat() {
  const [messages, setMessages] = useState<ThreadMessage[]>(INITIAL_MESSAGES);

  const data: AIChatData = {
    conversations: CONVERSATIONS,
    activeId: messages.length > 0 ? CONVERSATIONS[0].id : undefined,
    title: CONVERSATIONS[0].title,
    model: "gpt-5.2",
    messages,
    followUps: FOLLOW_UPS,
    starters: STARTERS,
    context: CONTEXT,
    user: { name: "Platform Admin" },
  };

  const send = (text: string) => {
    setMessages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        role: "user",
        at: new Date().toISOString(),
        content: text,
      },
    ]);
  };

  return (
    <AIChat
      data={data}
      onSend={send}
      onNewChat={() => setMessages([])}
      locale="en-US"
      className="h-[calc(100dvh-3.5rem)] min-h-[560px]"
    />
  );
}
