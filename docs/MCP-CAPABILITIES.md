# Official Stitch MCP and CLI capability matrix (observed evidence)

Empirical observations recorded against disposable test projects. Capabilities are integration-specific and may change as Google updates Stitch or its MCP server; re-verify after client or server updates.

## Environment

- **Date:** 2026-12-09
- **Client:** Antigravity `1.5.25` (`StitchMCP` integration, 18 exposed tools)
- **Disposable projects tested:**
  - `PROJECT_DESIGN` (V1), created via `StitchMCP` `create_project` (`origin: "MCP"`, `visibility: "PRIVATE"`)
  - `DESIGN_V2` (V2), migrated copy opened in Stitch Web UI (`origin: "REMIX"`, `visibility: "PRIVATE"`)

## Observed tool behavior

| Tool | `PROJECT_DESIGN` (V1) | `DESIGN_V2` (V2) | Observed notes / sanitized error |
|---|---|---|---|
| `list_projects` | Supported | Supported | Returns `projectType` (`PROJECT_DESIGN` or `DESIGN_V2`) and `origin` (`WEB`, `MCP`, `REMIX`). |
| `create_project` | Creates `PROJECT_DESIGN` | Not created by MCP | Always creates `projectType: "PROJECT_DESIGN"` with `origin: "MCP"`. Creating a `DESIGN_V2` project requires the Stitch Web UI (or migrating a project in the UI). |
| `get_project` | Supported | Supported | Returns project metadata and `screenInstances`. |
| `list_screens` | Supported | Supported | Returns screen resource IDs and downloadable file resource names. |
| `list_design_systems` | Not tested | Supported | Succeeded on empty `DESIGN_V2` project. |
| `update_project` (`title`) | Supported | Supported | Updated project title cleanly on both V1 and V2. Cannot change `projectType`. |
| `update_project` (`screen_instances`) | Not re-tested here | **Supported (verified)** | Partial-list merge by `id` preserved unlisted instances; `y: 0` is omitted in responses (protobuf default elision); `groupId` and `groupName` were silently dropped. |
| `download_file` | Not re-tested here | **Supported (verified)** | Returned screen HTML via `htmlCode.name` (`projects/<id>/files/node_<id>`). `list_screens` returned empty `screenshot: {}` on newly generated `DESIGN_V2` screens. |
| `generate_screen_from_text` | Not tested (quota conserved) | **Unsupported (failed)** | Fast failure (~2 s): `Encountered error in tool execution: Precondition check failed.` |
| `edit_screens` | Not tested (quota conserved) | **Unsupported (failed)** | Fast failure (~2 s) on an existing `DESIGN_V2` screen ID: `Encountered error in tool execution: Precondition check failed.` |
| `generate_variants` | Not tested (quota conserved) | **Unsupported (failed)** | Fast failure (~2 s) on an existing `DESIGN_V2` screen ID: `Encountered error in tool execution: Precondition check failed.` |

## Official Stitch CLI capability matrix (observed evidence)

- **Date:** 2026-12-21
- **Client:** `@google/stitch` CLI `0.14.2` (Windows, API-key auth), invoked as a shell tool
- **Projects:** an existing `DESIGN_V2` canvas project (reads, one disposable generated screen and its rename/move) and a read-only listing across `DESIGN_V2` and `PROJECT_DESIGN` projects

| Operation | CLI command | `DESIGN_V2` result | Notes |
|---|---|---|---|
| Auth check | `stitch status --json` | Supported | Reports `authenticated`, `authMethod`, `experiments.canvas`; key masked. `verified: false` means no API call was made. |
| List projects | `stitch find projects --json` | Supported | Returns `projectType` for both project types. |
| Canvas inventory | `stitch find nodes --project <id> --json` | Supported | Node `id` (`node_<id>`), `type`, `title`, `x`, `y`, `width`, `height`, `sourceUri`. Also `find files`, `find conversations`, `find comments`. |
| Download screen HTML | `stitch get file <sourceUri> --out <path>` | Supported | Screen HTML loads `../../tailwind.config.js` (also a project file) plus CDN assets. |
| Rename / move node | `stitch set node <node-id> --title ... --at x,y --etag ...` | **Supported (verified)** | Optimistic concurrency by `etag`; a re-read confirmed title and coordinates. Changes the canvas title only. |
| Generate / edit screens | `stitch create conversation`, `stitch create message ... --wait` | **Supported (verified)** | The Stitch agent created a new screen in about 1–2 minutes and returned `responseText` plus `screens[]`. Non-interactive; `--wait` is capped at 300 s; poll `get conversation` after a timeout. |
| Screen references | plain-text `@node_<id>` in the message | **Supported (verified)** | The agent resolved two mentioned screens and reported their exact titles without changing anything. No structured mention field exists. |
| Agent-generated images | `stitch get file images/...` | Not verified | The CLI's own guidance warns these may return `PERMISSION_DENIED` under API-key auth. |

## Routing implications for Stitch Orchestrator

1. **Prefer the official Stitch CLI (ADR-0003):** it covers inventory, node metadata, assets and `DESIGN_V2` generation/editing, which the official MCP cannot generate on.
2. **Detect `projectType` before dispatch:** `stitch find projects` (or `get_project` / `list_projects`) exposes `projectType` directly (`PROJECT_DESIGN` vs `DESIGN_V2`).
3. **Official MCP is a fallback:** `list_projects`, `get_project`, `list_screens`, `list_design_systems`, `update_project` and `download_file` work on `DESIGN_V2`; its three generation/editing tools fail precondition checks there (2026-12-09).
4. **Browser executor is a fallback:** use it when the CLI is missing or unauthenticated, when the user asks for it, or when a step needs the Stitch web UI.
5. **Shared screen IDs:** `DESIGN_V2` canvas node IDs from the CLI (`node_<id>`), official MCP `screenInstances[].id` and browser mention chip IDs (`data-mention-chip="node_<id>"`) share one format, so browser jobs reconcile exactly against `stitch find nodes`.
6. **Do not assume permanence:** re-probe when the CLI, official MCP tools or server versions change.
