"use client";

import { useState } from "react";
import { AIChat, type AIChatData } from "@/components/ai-chat";
import type { Conversation } from "@/components/ui/conversation-list";
import type { ThreadMessage } from "@/components/ui/chat-thread";
import { ResponseFeedback } from "@/components/ui/response-feedback";

// Sample data mirrors the official TuffUI AI Chat demo so the screen can be
// compared side by side with https://tuffui.com/components/ai-chat.
const today = new Date();
const at = (hours: number, minutes: number) => {
  const date = new Date(today);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
};

const CONVERSATIONS: Conversation[] = [
  {
    id: "q4-pricing",
    title: "Q4 pricing page copy",
    pinned: true,
    updatedAt: at(9, 20),
  },
  {
    id: "onboarding",
    title: "Onboarding interview notes",
    updatedAt: at(11, 15),
  },
  {
    id: "churn",
    title: "Churn reasons by plan",
    updatedAt: at(10, 40),
  },
  {
    id: "macros",
    title: "Support macros in German",
    updatedAt: at(9, 5),
  },
  {
    id: "release-notes",
    title: "Release notes for 2.4",
    updatedAt: at(8, 30),
  },
  {
    id: "hiring",
    title: "Hiring plan — design",
    updatedAt: at(8, 10),
  },
];

const STARTERS = [
  {
    id: "interview-questions",
    title: "Draft interview questions",
    hint: "Open-ended prompts for the new onboarding",
    prompt: "Draft five interview questions about the new onboarding.",
  },
  {
    id: "summarize",
    title: "Summarize these notes",
    hint: "Decisions, owners and next steps",
    prompt: "Summarize the onboarding interview notes.",
  },
  {
    id: "open-questions",
    title: "Find the open questions",
    hint: "What we still need to learn",
    prompt: "Which questions are still open from the interviews?",
  },
  {
    id: "turn-into-plan",
    title: "Turn notes into a plan",
    hint: "Milestones and owners",
    prompt: "Turn the interview notes into a plan with owners.",
  },
];

const CONTEXT = {
  limit: 200_000,
  segments: [
    { id: "system", label: "System", tokens: 2_100 },
    { id: "tools", label: "Tools", tokens: 4_200, detail: "12 tools" },
    { id: "history", label: "History", tokens: 6_800 },
  ],
};

const INITIAL_MESSAGES: ThreadMessage[] = [
  {
    id: "m1",
    role: "user",
    at: at(11, 14),
    content: "Draft five interview questions about the new onboarding.",
  },
  {
    id: "m2",
    role: "assistant",
    at: at(11, 15),
    content: (
      <div className="flex w-full flex-col gap-3">
        <p>
          Here are five: what did you expect to do first, what made you pause, how did you invite
          your team, what did you skip, and what would you change first? I kept them open-ended so
          people describe what they did rather than rate it.
        </p>
        <ResponseFeedback />
      </div>
    ),
  },
];

export function AdminAiChat() {
  const [messages, setMessages] = useState<ThreadMessage[]>(INITIAL_MESSAGES);

  const data: AIChatData = {
    conversations: CONVERSATIONS,
    activeId: messages.length > 0 ? CONVERSATIONS[1].id : undefined,
    title: CONVERSATIONS[1].title,
    model: "opus-5.5",
    messages,
    starters: STARTERS,
    context: CONTEXT,
    user: { name: "Maya Chen" },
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
