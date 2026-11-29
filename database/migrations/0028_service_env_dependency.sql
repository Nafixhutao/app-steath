-- Cross-Service Environment Variable references. A Service that uses
-- `${{other-service.KEY}}` depends on that Service: when the target's variables
-- change, the dependent's revision is bumped so the dashboard reports that its
-- running container holds stale values. Both sides cascade with the Service, so
-- deleting a Service cannot leave a dangling edge.
CREATE TABLE "service_env_dependency" (
  "serviceId" text NOT NULL REFERENCES "service" ("id") ON DELETE CASCADE,
  "dependsOnServiceId" text NOT NULL REFERENCES "service" ("id") ON DELETE CASCADE,
  PRIMARY KEY ("serviceId", "dependsOnServiceId"),
  CONSTRAINT "service_env_dependency_not_self" CHECK ("serviceId" <> "dependsOnServiceId")
);

-- The recursive dependent walk starts from the target, so it needs its own index.
CREATE INDEX "idx_service_env_dependency_target"
ON "service_env_dependency" ("dependsOnServiceId");
