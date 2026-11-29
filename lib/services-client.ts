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
  /** Set when this Service is a Preview environment of another Service. */
  previewOfServiceId: string | null;
  /** When the Preview is stopped automatically; null for a normal Service. */
  previewExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A read-only snapshot of the configuration; Environment Values are not included. */
export type ServiceManifest = {
  version: 1;
  service: {
    name: string;
    slug: string;
    repoUrl: string;
    branch: string;
    dockerfilePath: string;
    containerPort: number;
    healthPath: string | null;
    cpuLimit: number;
    memoryLimitMb: number;
    autoDeploy: boolean;
  };
  volume: { mountPath: string; sizeMb: number } | null;
  environment: string[];
  revision: number;
  liveRevision: number | null;
  drift: boolean;
};

export function getServiceManifest(serviceId: string): Promise<ServiceManifest> {
  return request<ServiceManifest>(`/api/services/${encodeURIComponent(serviceId)}/manifest`);
}

export type PreviewEnvironment = ServiceSummary;

export type CreatedPreview = {
  preview: PreviewEnvironment;
  deployment: { id: string; status: string };
};

export function listPreviews(serviceId: string): Promise<PreviewEnvironment[]> {
  return request<PreviewEnvironment[]>(`/api/services/${encodeURIComponent(serviceId)}/previews`);
}

export function createPreview(
  serviceId: string,
  input: { branch?: string; ttlHours?: number },
): Promise<CreatedPreview> {
  return request<CreatedPreview>(`/api/services/${encodeURIComponent(serviceId)}/previews`, {
    method: "POST",
    body: input,
  });
}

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
  not_deployed: "Belum di-deploy",
  deploying: "Sedang deploy",
  running: "Berjalan",
  stopped: "Berhenti",
  failed: "Gagal",
  suspended: "Ditangguhkan",
};

export function serviceStatusLabel(status: ServiceStatus): string {
  return STATUS_LABELS[status] ?? status;
}
// Re-export service sub-resource clients to provide a single deep Service client seam
export * from "./volumes-client";
export * from "./environment-variables-client";
export * from "./deployments-client";
export * from "./custom-domains-client";
