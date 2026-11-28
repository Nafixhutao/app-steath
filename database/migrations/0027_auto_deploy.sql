-- Auto-deploy turns a push into a Deployment without a webhook: the worker
-- polls the branch head of a public repository and triggers a Build when the
-- commit changes. `lastAutoDeploySha` is the commit the poller already acted
-- on, so a Build that failed is not retried on every pass and two workers
-- cannot trigger the same push twice.
--
-- Existing Services start with auto-deploy off so shipping this does not
-- rebuild every running Service at once; new Services start with it on.
ALTER TABLE "service"
  ADD COLUMN "autoDeploy" boolean NOT NULL DEFAULT false,
  ADD COLUMN "lastAutoDeploySha" text;

ALTER TABLE "service" ALTER COLUMN "autoDeploy" SET DEFAULT true;
