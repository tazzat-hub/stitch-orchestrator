---
name: stitch-manage
description: Mechanically inventory Stitch projects and screens, maintain stable reference identifiers, coordinate authorized canvas metadata changes and export assets using official MCP.
---

# Screen and project management

Use discovered official Stitch MCP tools for inventory, metadata updates and asset retrieval. Read-only requests must not mutate.

## Official MCP tool mechanics (verify against your installed server)

- **Project and canvas inventory:** call `get_project` (`name: "projects/<id>"`) for canvas `screenInstances` (labels, coordinates, dimensions, hidden flags) and `list_screens` (`projectId`) for screen resource IDs and downloadable file names (`html_code.name`, `screenshot.name`).
- **Renaming, repositioning, or hiding screens:** use `update_project` with `updateMask: ["screen_instances"]`. Preserve existing instance fields (`id`, `sourceScreen` or `sourceAsset`, `type`, `width`, `height`) and verify updated labels and coordinates in the response. Note that `update_screen` updates HTML/screenshot content only and cannot rename screens.
- **API merge and response quirks to verify:** `update_project` merges instances by `id` (leaving unlisted instances intact, though sending all intended targets and checking the response is safer); `x: 0` or `y: 0` coordinates may be omitted in responses; fields such as `groupId`, `groupName`, or `TEXT_INSTANCE` nodes may be silently ignored depending on API version—always verify the returned `screenInstances`.
- **Asset export:** retrieve screen HTML or screenshots through `download_file` using `html_code.name` or `screenshot.name`. Never fetch `downloadUrl` directly as a raw asset.

## Identifier and mutation discipline

- Keep project IDs, screen resource IDs, canvas instance IDs and optional four-digit `@NNNN` reference prefixes distinct.
- When the user uses `@NNNN` prefixes for Stitch Orchestrator mentions, require unique exact four-digit prefixes at the start of each screen label, preserve assigned IDs across moves or archival, and never reuse retired IDs.
- Perform only requested naming, positioning, or archival operations. Do not impose design conventions, visual layouts, or archival judgments.
- Acquire a cooperative project reservation before mutating when coordinating with other agents or browser jobs.
- Follow the user's local export paths and keep private project data out of version-controlled repositories. Do not give design review or implementation advice.
