import { request } from "@/lib/platform/http";
import type { DatabaseEngine } from "@/lib/databases-client";

export type QuotaCount = { used: number; limit: number };

export type UsageTotals = {
  cpu: number;
  memoryMb: number;
  volumeMb: number;
  databaseMb: number;
};

export type ServiceUsageSummary = {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  status: string;
  cpuUsage: number;
  cpuLimit: number;
  memoryUsageMb: number;
  memoryLimitMb: number;
  volumeUsageMb: number;
  volumeLimitMb: number;
};

export type DatabaseUsageSummary = {
  id: string;
  projectId: string;
  projectName: string;
  engine: DatabaseEngine;
  version: string;
  status: string;
  usageMb: number;
  storageLimitMb: number;
  overQuota: boolean;
};

export type ProjectUsageSummary = {
  id: string;
  name: string;
  serviceCount: number;
  serviceLimit: number;
  databaseCount: number;
  databaseLimit: number;
};

export type OrganizationUsage = {
  capturedAt: string | null;
  limits: {
    projectsPerOrganization: number;
    servicesPerProject: number;
    servicesPerOrganization: number;
    databasesPerProject: number;
    cpuPerService: number;
    memoryMbPerService: number;
    volumeMbPerService: number;
    databaseStorageMb: number;
    buildConcurrencyPerNode: number;
    logRetentionDays: number;
  };
  counts: {
    projects: QuotaCount;
    services: QuotaCount;
    databases: { used: number };
  };
  totals: UsageTotals;
  projects: ProjectUsageSummary[];
  services: ServiceUsageSummary[];
  databases: DatabaseUsageSummary[];
  projection: {
    windowDays: number;
    serviceGrowthPerWeek: number;
    projectGrowthPerWeek: number;
    weeksToServiceLimit: number | null;
    weeksToProjectLimit: number | null;
  };
};

export function getOrganizationUsage(): Promise<OrganizationUsage> {
  return request<OrganizationUsage>("/api/usage");
}
