---
name: stitch-manage
description: Mechanically inventory Stitch projects and screens, maintain stable reference identifiers, coordinate authorized canvas metadata changes and export assets using official MCP.
---
# Mechanical management

Use discovered official MCP capabilities for inventory and assets. Read-only requests must not mutate. Keep project ID, screen resource ID, canvas instance ID and optional four-digit reference distinct. If the user uses @NNNN labels, require unique exact prefixes and preserve established IDs; don't reuse archived identifiers. Do not impose a design convention, layout or archival judgment; perform requested naming/positioning/archive operations only. Acquire cooperative reservation for mutation; inspect current state and verify response. Do not assume API merge semantics across versions: inspect actual behavior before updating; preserve unrelated instances and fields. Download requested assets through supported official tools, not untrusted direct URLs. Follow user's local export paths; don't expose private data. No design review or implementation advice.
