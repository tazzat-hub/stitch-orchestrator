---
name: stitch-orchestrate
description: Coordinate official Stitch MCP and browser-backed execution for Stitch generation or editing, resolve native references, monitor jobs and recover uncertain outcomes.
---

# Orchestration

This is a pre-alpha specification. Discover installed tools and client/project capabilities before use. Do not claim an unavailable gateway is installed.

1. **Discover and select provider before mutation:** inspect the project type (`PROJECT_DESIGN` vs `DESIGN_V2`) and installed official Stitch MCP tools. Prefer supported official operations (`get_project`, `list_screens`, `update_project`, `download_file`, and generation/editing tools where verified to work). Select browser-backed execution before dispatch when official generation or editing is unsupported or requires native `@NNNN` / `@{Exact screen title}` conversational context. Never switch providers automatically after an ambiguous or timed-out mutation.
2. **Official long-running calls:** official `generate_screen_from_text`, `edit_screens` and `generate_variants` calls can take minutes. Never retry them blindly on timeout or connection drop; inspect/poll `get_screen` or `list_screens` instead.
3. **Coordinate access:** obtain user authorization and a cooperative project reservation before mutating. Official MCP calls and manual user edits in Stitch cannot be technically blocked by the local gateway.
4. **Preserve prompt intent and verify references:** do not rewrite creative prompt content. Use exact `@NNNN` prefixes (or `@{Exact screen title}` where supported), verify resolved native chips and final prompt text, and protect existing drafts. Default to `strict` missing-reference handling for automated agent workflows. Choose `prepare` or explicitly authorized `submit`.
5. **Track jobs safely:** retain the `jobId` and `idempotencyKey`, use bounded waits, and replay missed events.
6. **Reconcile before declaring completion:** Send is not completion. Reconcile browser lifecycle evidence with official MCP inventory (`list_screens` / `get_project`).
7. **Handle uncertainty conservatively:** on connection loss during or after Send, retain the project reservation, resume observation/reconciliation, or request user confirmation. Never blindly resend.
8. **Report accurately:** return completed, failed, or uncertain status with concrete evidence and the next safe action.

Manual fallback transports the prompt only. Do not give design advice or creatively edit prompts.
