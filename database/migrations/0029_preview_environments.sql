-- Preview environments are Services with a parent. A preview gets its own row,
-- hostname, container, and Deployments, which means the existing deploy and
-- routing path works unchanged; the parent link is what keeps it out of the
-- Service lists and Quota counts. Deleting the parent removes its previews.
ALTER TABLE "service"
  ADD COLUMN "previewOfServiceId" text REFERENCES "service" ("id") ON DELETE CASCADE,
  ADD COLUMN "previewExpiresAt" timestamptz;

-- The preview panel reads by parent, and the expiry pass reads by deadline.
CREATE INDEX "idx_service_preview_parent"
ON "service" ("previewOfServiceId")
WHERE "previewOfServiceId" IS NOT NULL;

CREATE INDEX "idx_service_preview_expiry"
ON "service" ("previewExpiresAt")
WHERE "previewOfServiceId" IS NOT NULL AND "previewExpiresAt" IS NOT NULL;
