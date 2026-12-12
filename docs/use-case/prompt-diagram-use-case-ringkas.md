# Image Prompt — Stealth Hosting Use Case Diagram (2 Actors)

A ready-to-paste prompt for an AI Image Generator. Rendered output: `09-ringkas-2-aktor.png`.

- **Actors:** Customer (Organization Member), Platform Admin
- **Login/Logout:** one shared use case in the middle, associated with both actors
- **Relationships:** `«include»`/`«extend»` attached to their parent, with no separate panel
- **No UC codes** and no sequence numbers

## Use cases drawn

**Customer (left, 11):**
Register an Account · Manage the Organization, Team & Quota · Monitor Quota ·
Manage Projects · Deploy a Service · Manage a Service ·
Manage Runtime & Environment Variables · Manage Volumes ·
View Database Details · Manage Databases & Backups · Add a Custom Domain

**Platform Admin (right, 12):**
View the Platform Overview · Monitor Infrastructure & Nodes · Browse Build Logs ·
Review Traces & Errors · Review the Build & Run Queue · Monitor Platform Usage ·
Manage Incidents · Manage the Status Page · Handle Abuse Reports ·
Review Scan Findings · Suspend Services & Organizations ·
Manage Accounts & Sign-in Providers

**Shared (middle):** Login / Logout — connected to Customer and Platform Admin.

**Extensions (small ellipses):**

- Accept an Organization Invitation → `«include»` to **Login / Logout**
- Cancel a Deployment → `«extend»` to **Deploy a Service**
- Reveal a Database Password → `«extend»` to **View Database Details**
- Verify a Custom Domain → `«extend»` to **Add a Custom Domain**

---

## PROMPT (copy starting from the line below)

```text
Create one professional UML Use Case Diagram for a PaaS platform. Technical book-diagram style, not an illustration.

TITLE
- Top center, bold: "Use Case Diagram — Stealth Hosting Platform"
- Smaller second line: "System: Stealth Hosting Platform (PaaS) — Control Plane"

CANVAS
- Landscape, at least 2800 x 2000, vector-sharp, white background #FFFFFF.
- No texture, watermark, shadow, gradient, or 3D effect.
- Sans-serif font (Inter/Helvetica), black text, readable at 100% zoom.
- All labels in English, exact spelling, with no UC codes or sequence numbers.

SYSTEM BOUNDARY
- Rounded rectangle, #2F3E4E 2px stroke, #FBFCFE fill, 63% of the canvas width, centered.
- Bold label in the top left corner: "Stealth Hosting Platform", small caption "System boundary — Control Plane".

EXACTLY TWO ACTORS, outside the system boundary, UML stick figures, vertically centered:
- Left: "Customer" with the sub-label "(Organization Member)".
- Right: "Platform Admin".

LEFT COLUMN USE CASES (11 ellipses): "Register an Account", "Manage the Organization, Team & Quota", "Monitor Quota", "Manage Projects", "Deploy a Service", "Manage a Service", "Manage Runtime & Environment Variables", "Manage Volumes", "View Database Details", "Manage Databases & Backups", "Add a Custom Domain".

RIGHT COLUMN USE CASES (12 ellipses): "View the Platform Overview", "Monitor Infrastructure & Nodes", "Browse Build Logs", "Review Traces & Errors", "Review the Build & Run Queue", "Monitor Platform Usage", "Manage Incidents", "Manage the Status Page", "Handle Abuse Reports", "Review Scan Findings", "Suspend Services & Organizations", "Manage Accounts & Sign-in Providers".

SHARED USE CASE IN THE MIDDLE: one more prominent ellipse reading "Login / Logout", placed exactly between the two columns, at the same height as both actors. Draw one solid line without an arrow from Customer to the left side of this ellipse, and one solid line without an arrow from Platform Admin to the right side of this ellipse. Both lines are almost horizontal, crossing the empty gap between the two columns without crossing any other ellipse.

Arrange each column in two blocks (6 ellipses on top, the rest below) so there is the widest possible horizontal gap in the middle for the Login / Logout lines.

«include» AND «extend» RELATIONSHIPS, WITH NO SEPARATE PANEL:
- "Accept an Organization Invitation" (small ellipse in the middle, below Login / Logout) with a dashed arrow pointing up to "Login / Logout", the «include» label beside the arrow.
- "Cancel a Deployment" (small ellipse) dashed arrow to the left toward "Deploy a Service", «extend» label.
- "Reveal a Database Password" arrow to the left toward "View Database Details", «extend» label.
- "Verify a Custom Domain" arrow to the left toward "Add a Custom Domain", «extend» label.

ASSOCIATIONS
- Solid lines without arrows from Customer to all eleven ellipses in the left column.
- Solid lines without arrows from Platform Admin to all twelve ellipses in the right column.
- No line crosses an ellipse.

LEGEND at the bottom left, outside the system boundary: stick figure = "Actor"; ellipse = "Use Case"; solid line = "Association"; dashed arrowed line = "«include» / «extend»".

PROHIBITIONS
1. Do not add actors, use cases, or lines beyond the list.
2. Do not write "User", "Admin", "Superadmin", "Public Visitor", "Server Instance", "Worker", or "Caddy".
3. Do not change or misspell any label; no UC codes or sequence numbers.
4. Do not split relationships into a separate panel or box.
5. Do not put arrows on the actor–use case association lines.
6. Do not use a dark background, gradients, icons, photos, or cartoon style.
```

## Accuracy notes

1. Login and logout are **merged into one use case** as requested, and associated with both actors because both use the same Better Auth authentication.
2. There is no self-registration for the Platform Admin — its accounts are defined by `PLATFORM_ADMIN_EMAILS`, so only the Customer has "Register an Account".
3. `«include»` from Accept an Organization Invitation to Login / Logout: accepting an invitation always needs a session.
4. `«extend»` is only for optional behavior: cancel a deployment, verify a domain, reveal a password.
5. The `owner`/`admin`/`member` roles are not actors; they are permission limits inside the Customer.
