import { request } from "@/lib/platform/http";

export type ServiceStatus =
  "not_deployed" | "deploying" | "running" | "stopped" | "failed" | "suspended";

export type ServiceSummary = {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  repoUrl: string;
  branch: string;
  dockerfilePath: string;
  containerPort: number;
  healthPath: string | null;
  status: ServiceStatus;
  platformHostname: string;
  url: string;
  cpuLimit: number;
  memoryLimitMb: number;
  /** True when a push to `branch` starts a Deployment by itself. */
  autoDeploy: boolean;
  /** True when Environment Variable changes are not live yet. */
  needsRedeploy: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CreateServiceInput = {
  name: string;
  repoUrl: string;
  branch?: string;
  dockerfilePath?: string;
  containerPort?: number;
  healthPath?: string;
};

export function listServices(projectId: string): Promise<ServiceSummary[]> {
  return request<ServiceSummary[]>(`/api/projects/${encodeURIComponent(projectId)}/services`);
}

export type OrganizationService = ServiceSummary & { projectName: string };

export function listOrganizationServices(): Promise<OrganizationService[]> {
  return request<OrganizationService[]>("/api/services");
}

export function getService(serviceId: string): Promise<ServiceSummary> {
  return request<ServiceSummary>(`/api/services/${encodeURIComponent(serviceId)}`);
}

export function createService(
  projectId: string,
  input: CreateServiceInput,
): Promise<ServiceSummary> {
  return request<ServiceSummary>(`/api/projects/${encodeURIComponent(projectId)}/services`, {
    method: "POST",
    body: input,
  });
}

export function deleteService(serviceId: string, confirmation: string): Promise<{ id: string }> {
  return request<{ id: string }>(`/api/services/${encodeURIComponent(serviceId)}`, {
    method: "DELETE",
    body: { confirmation },
  });
}

export function setServiceAutoDeploy(
  serviceId: string,
  autoDeploy: boolean,
): Promise<ServiceSummary> {
  return request<ServiceSummary>(`/api/services/${encodeURIComponent(serviceId)}`, {
    method: "PATCH",
    body: { autoDeploy },
  });
}

const STATUS_LABELS: Record<ServiceStatus, string> = {
  not_deployed: "Not deployed",
  deploying: "Deploying",
  running: "Running",
  stopped: "Stopped",
  failed: "Failed",
  suspended: "Suspended",
};

export function serviceStatusLabel(status: ServiceStatus): string {
  return STATUS_LABELS[status] ?? status;
}
// Re-export service sub-resource clients to provide a single deep Service client seam
export * from "./volumes-client";
export * from "./environment-variables-client";
export * from "./deployments-client";
export * from "./custom-domains-client";
