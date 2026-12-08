# Popup and dashboard requirements

## Extension popup

Retain the v0.4.0 dark interface, logo, composer, project selector, exact mention preparation, auto-submit off by default, draft-clear confirmation, activity and diagnostics. Add gateway status, pairing, remote opt-in and kill switch, job ownership/status, safe cancellation and a dashboard link. Manual execution works without the gateway. The popup never owns jobs, and closing it does not cancel them. Restore state when reopened and block conflicting mutations to the same project. Do not invent progress percentages.

## Dashboard

An optional UI served by the gateway, not a separate service. P0 operational views: health/connections, jobs/details, diagnostics and settings/pairing. P1 events, reservations and token revocation. No canvas clone, design editor, prompt design platform or agent manager. Use same schemas/error catalog and event stream as agents, no separate business logic. Official MCP status is last checked/unknown unless verified by client. Authenticated UI, minimal local assets, no telemetry or external CDN. Dashboard remains unnecessary for execution.

## Design changes

Design only the new states after validating gateway capabilities. Preserve current identity; proposed small set: extension connection/pairing, remote job, permission settings, dashboard overview, jobs/details, diagnostics/events, settings/security. No mandatory full redesign. This document governs our own product UI; public agent skills must not teach design.
