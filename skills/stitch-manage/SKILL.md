---
name: stitch-manage
description: Mechanically inventory Stitch projects and screens, maintain stable reference identifiers, coordinate authorized canvas metadata changes and export assets using official MCP.
---

# Screen and project management

Use discovered official MCP capabilities for inventory and assets. Read-only requests must not mutate.

Keep project IDs, screen resource IDs, canvas instance IDs and optional four-digit references distinct. When the user uses `@NNNN` labels, require unique exact prefixes, preserve established IDs and never reuse archived identifiers.

Perform only requested naming, positioning or archival operations. Do not impose design conventions, layouts or archival judgments. Acquire a cooperative reservation before mutation; inspect current state and verify the response. Verify API merge behavior before updating and preserve unrelated instances and fields.

Download requested assets through supported official tools, not untrusted direct URLs. Follow the user's local export paths and protect private data. Do not give design review or implementation advice.
