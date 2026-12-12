# Spec: Transactional email (Resend + Mailjet)

Status: `ready-for-agent` — implementation done, awaiting deploy & verification.
Decision: [ADR-0014](../../docs/adr/0014-dual-email-providers.md).

## Goal

A Platform Admin can set the Resend and Mailjet credentials, the From address, quota, and priority from Admin Console → Settings, without redeploying. The worker sends email from the outbox with automatic failover.

## Scope

- The `email_provider` table (1 row per provider) + `email_outbox` (migration `0026`).
- `lib/platform/email-settings.ts` — encrypted credentials, local quota, provider picker.
- `lib/platform/mailer.ts` — enqueue, deliver, retry, outbox list.
- Admin API: GET/PUT providers, POST test, GET outbox, POST retry.
- Worker: `processOutboxBatch()` every 30 seconds.
- An "Email providers" panel in `app/admin/settings/**` (features/admin stays verbatim).

## Non-goals

- Bounce/complaint webhooks, email templates, integration into the auth flow (later).
- A self-hosted SMTP server (port 25 is blocked on the VPS).

## Done criteria

- `npm run ci` green; email tests with the provider API stubbed.
- Production deploy + health OK.
- Admin Console → Settings shows the Email providers panel; a test email is delivered to an address verified by the provider.
