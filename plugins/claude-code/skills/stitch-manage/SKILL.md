---
name: stitch-manage
description: Mechanically inventory Stitch projects and screens, maintain stable reference identifiers, coordinate authorized canvas metadata changes and export assets using the official Stitch CLI, with official MCP as a fallback.
---

# Screen and project management

Use Google's official Stitch CLI (`stitch`, npm `@google/stitch`) for inventory, metadata updates and asset retrieval. Fall back to discovered official Stitch MCP tools only when the CLI is not installed or not authenticated (`stitch status --json`). Read-only requests must not mutate.

## Stitch CLI mechanics (verify flags with `stitch <verb> <resource> --help`)

- **Always pass `--json`** and read `success`, `error.code` and `error.remediation`. Pass `--project <id>` on every call; do not run `stitch config set project`, which writes `.stitch.json` into the current folder. Run the CLI outside version-controlled repositories.
- **Inventory:** `stitch find projects --json` (`projectType`: `DESIGN_V2` canvas or `PROJECT_DESIGN` classic), `stitch find nodes --project <id> --json` (node `id` such as `node_<id>`, `type`, `title`, `x`, `y`, `width`, `height`, `sourceUri`), `stitch get node <node-id> --project <id> --json` (includes `etag`) and `stitch find files --project <id> --json` (metadata only).
- **Renaming, repositioning or resizing:** `stitch set node <node-id> --title "<title>" --at <x>,<y> --etag '<etag>' --project <id> --json` and `stitch resize node <node-id> --size <w>x<h> --project <id> --json`. Always pass the current `etag`; on `ETAG_CONFLICT` re-read, rebase the requested change and retry. Re-read with `get node` and compare title and coordinates. A canvas rename does not change text inside the screen HTML. `remove node` takes a node off the canvas and keeps its file. `add`, `set`, `remove` and `resize` support `--dry-run`.
- **Asset export:** `stitch get file <sourceUri> --out <path> --project <id> --json`. Screen HTML may load sibling project files by relative path (for example `tailwind.config.js`); fetch those too when a local render is needed. Never fetch `downloadUrl` values directly.
- **Links:** resolve canvas URLs with `stitch url node <node-id> --project <id> --json`; never construct them.

## Official MCP fallback

- `get_project` (`name: "projects/<id>"`) returns `screenInstances`; `list_screens` returns screen resource IDs and file names; `download_file` retrieves `html_code.name` or `screenshot.name`.
- Rename, move or hide with `update_project` and `updateMask: ["screen_instances"]`, preserving existing instance fields (`id`, `sourceScreen` or `sourceAsset`, `type`, `width`, `height`). `update_screen` changes content only. Fields such as `groupId` or `TEXT_INSTANCE` nodes may be silently ignored, and `x: 0` / `y: 0` may be omitted in responses: verify the returned `screenInstances`.

## Identifier and mutation discipline

- Keep project IDs, canvas node IDs (`node_<id>`), screen resource IDs, optional four-digit `@NNNN` label prefixes, tab IDs and browser session IDs distinct.
- When the user uses `@NNNN` prefixes, require unique exact four-digit prefixes at the start of each screen title, preserve assigned IDs across moves or archival, and never reuse retired IDs.
- Perform only requested naming, positioning or archival operations. Do not impose design conventions, visual layouts or archival judgments.
- Acquire a cooperative project reservation (`project_acquire_lock`) before mutating when coordinating with other agents or browser jobs, and release it (`project_release_lock`) after verifying the result. The gateway cannot technically block direct CLI or MCP calls; say so.
- Follow the user's local export paths and keep private project data out of version-controlled repositories. Do not give design review or implementation advice.
