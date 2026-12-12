# Self-hosted S3 object storage on one shared MinIO server

Customers need S3-compatible object storage: a bucket per Project, Access Key/Secret Key for the customer's application to use through an AWS SDK, a public URL for Public buckets, and quotas. We chose **MinIO** on this one VPS, with **one shared server** for all tenants, not a container per bucket. Because community MinIO images were pulled from the public registry in 2026, the server used is the community fork `pgsty/silo` (compatible with the S3 API, the `MINIO_*` variables, and the data format); the `mc` client comes from the last MinIO release still available.

Isolation is not in containers but inside MinIO: every Bucket gets a physical name derived from the id, an IAM user, a policy covering only that bucket, and a hard quota. The Control Plane stores the name, Access Key, and Secret Key encrypted; the Node Agent — the only process holding the Docker socket — creates and deletes the objects, users, policies, and installs the Caddy route for the `s3.<Platform Domain>` endpoint (path-style). This follows the pattern of [ADR-0012](0012-shared-database-servers.md): a container per tenant uses up RAM and is impossible to sustain on the free tier.

Accepted consequences:

- MinIO runs as a platform service in Compose, not a container the Agent creates per Project. If the server dies, every bucket dies with it — but the Agent can start it again without losing data thanks to the `minio_data` Volume.
- The endpoint uses **path-style** (`https://s3.<domain>/<bucket>/<key>`), so it needs no extra wildcard DNS beyond the existing `*.<platform-domain>` ingress. Customer SDKs must enable `forcePathStyle: true`.
- The storage quota is enforced by MinIO per bucket, not by counting bytes in the dashboard; the usage shown is informational.
- The Secret Key is encrypted with `ENV_ENCRYPTION_KEY` and only returned through the reveal endpoint for owner/admin; it never appears in the bucket list payload, logs, or audit events.
- The Cloudflare edge limits one HTTP request (about 100 MB on the Free plan), so large uploads must be multipart. That is a network limit, not a MinIO limit.
