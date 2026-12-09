---
status: superseded by ADR-0004
---

# Shared HTML/PHP hosting for the MVP

We build the MVP as shared hosting for HTML/PHP websites, not a container platform. This is the fastest path to a product that is genuinely usable and matches the target already written in the README. The consequences: runtimes other than PHP are unsupported, isolation happens per Website, and the container PaaS becomes a separate upgrade path rather than an MVP feature.
