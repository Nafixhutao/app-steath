import { request } from "@/lib/platform/http";
import type { AssistantModel } from "@/lib/platform/assistant/types";

/** Client bindings for the Admin Console's AI provider settings. */

export type AssistantProviderSummary = {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string | null;
  active: boolean;
  hasKey: boolean;
  keyPreview: string;
  updatedAt: string;
};

export type DeploymentProviderSummary = {
  label: string;
  baseUrl: string;
  defaultModel: string | null;
  hasKey: boolean;
};

export type AssistantProvidersResponse = {
  providers: AssistantProviderSummary[];
  deployment: DeploymentProviderSummary | null;
};

export type AssistantProviderInput = {
  label?: string;
  baseUrl?: string;
  apiKey?: string;
  defaultModel?: string | null;
  active?: boolean;
};

export function getAssistantProviders(): Promise<AssistantProvidersResponse> {
  return request<AssistantProvidersResponse>("/api/admin/assistant/providers", {
    cache: "no-store",
  });
}

export function createAssistantProvider(
  input: AssistantProviderInput,
): Promise<AssistantProviderSummary> {
  return request<AssistantProviderSummary>("/api/admin/assistant/providers", {
    method: "POST",
    body: input,
  });
}

export function importDeploymentProvider(): Promise<AssistantProviderSummary> {
  return request<AssistantProviderSummary>("/api/admin/assistant/providers", {
    method: "POST",
    body: { source: "environment" },
  });
}

export function updateAssistantProvider(
  id: string,
  input: AssistantProviderInput,
): Promise<AssistantProviderSummary> {
  return request<AssistantProviderSummary>(
    `/api/admin/assistant/providers/${encodeURIComponent(id)}`,
    { method: "PATCH", body: input },
  );
}

export function deleteAssistantProvider(id: string): Promise<{ id: string }> {
  return request<{ id: string }>(`/api/admin/assistant/providers/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function testAssistantProvider(input: {
  id?: string;
  baseUrl?: string;
  apiKey?: string;
}): Promise<{ baseUrl: string; models: AssistantModel[] }> {
  return request<{ baseUrl: string; models: AssistantModel[] }>(
    "/api/admin/assistant/providers/test",
    { method: "POST", body: input },
  );
}
