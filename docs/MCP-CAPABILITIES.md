# Official Stitch MCP capability matrix (observed evidence)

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

## Routing implications for Stitch Orchestrator

1. **Detect `projectType` before dispatch:** `get_project` / `list_projects` exposes `projectType` directly (`PROJECT_DESIGN` vs `DESIGN_V2`).
2. **Use official MCP for inventory, metadata and assets on `DESIGN_V2`:** `list_projects`, `get_project`, `list_screens`, `list_design_systems`, `update_project`, and `download_file` work without browser automation.
3. **Route `DESIGN_V2` generation and editing to the browser executor before dispatch:** all three official generation/editing tools (`generate_screen_from_text`, `edit_screens`, `generate_variants`) currently fail precondition checks on `DESIGN_V2`, and no V2 conversational agent-chat tool is exposed by `StitchMCP`.
4. **Direct browser-to-MCP screen ID correlation:** `DESIGN_V2` screen resource IDs (`node_<id>`), canvas `screenInstances[].id`, and Stitch browser mention chip IDs (`data-mention-chip="node_<id>"`) share the same identifier format, enabling exact reconciliation between browser-verified mentions and official MCP inventory.
5. **Do not assume permanence:** treat `"Precondition check failed."` as an observed integration capability gap as of 2026-12-09 (Antigravity `1.5.25`), not a permanent API law. Re-probe when official MCP tools or server versions change.
