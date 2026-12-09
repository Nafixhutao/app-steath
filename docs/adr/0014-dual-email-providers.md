# Transactional email: two providers with an outbox

Customers need transactional email (verification, password reset, notifications). A self-hosted MTA is not possible on this VPS: the provider blocks outbound port 25 and there is no PTR/MX/DKIM/DMARC yet, so delivering directly to third-party MXs cannot be relied on (see the team discussion of 25 Nov 2026). We chose a **transactional email provider**, with **Resend as primary** and **Mailjet as fallback**, configured from Admin Console → Settings.

Both providers have a permanent free tier: Resend 3,000 emails/month (100/day), Mailjet 6,000 emails/month (200/day). The worker counts local usage per provider and moves sending to the next provider when the local quota runs out or the provider answers 429 — a total of ~9,000 emails/month at no cost.

Every email is written to the `email_outbox` table before the provider is called. The worker picks rows with `FOR UPDATE SKIP LOCKED`, uses the row id as the **Idempotency-Key** in Resend and **CustomID** in Mailjet, then records the result. That way a crash, timeout, or failover never sends the same email twice. Credentials are encrypted with `ENV_ENCRYPTION_KEY` and never returned by the API.

Accepted consequences:

- The Admin Console email configuration lives in `app/admin/settings/**` and imports the `features/admin/**` primitives; the Forge files stay verbatim (ADR-0008). There is no new sidebar navigation item — the panel appears on the existing Settings page.
- DNS is required: one SPF record that includes both providers, two DKIM selectors, and one DMARC aligned with `From:`. Two SPF records cause a `PermError`.
- The local quota is an estimate; the provider remains the source of truth. If a provider changes its limit, an admin can change the number in the panel without a deploy.
- A message that fails after 5 attempts is `failed` and can be retried from the panel. There is no bounce/complaint webhook in this iteration.
- The email templates are not yet connected to the Better Auth flow; the next iteration will use `enqueueEmail()` from the verification/password reset flow.
