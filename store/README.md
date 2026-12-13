# Store and README image templates

`pnpm store:screenshots` (`scripts/store-screenshots.mjs`) renders these templates into `docs/store/`. See [Chrome Web Store images](../docs/CHROME-WEB-STORE.md#images) for which file goes in which Store slot.

- `templates/` are static HTML rebuilds of the Stitch designs "Store templates · Stitch Orchestrator" (screens 0008–0014: T1–T5, P1, P2) with one stylesheet, `store.css`. They load nothing from the network.
- An element with `data-demo="extension|dashboard"` and `data-scenario="<id>"` receives a capture of that Pages demo scenario (`scripts/pages-demo-fixtures.mjs`) at the element's exact CSS size and device scale factor 2. `data-scroll-to="<selector>"` scrolls the panel until that element sits at the bottom; `data-scroll-top="<selector>"` scrolls it until that element sits at the top, so panels side by side line up. `data-version` receives the version from `apps/extension/manifest.json`.
- `fonts/` holds Roboto (variable weight, Latin subset, from Fontsource) under the [SIL Open Font License 1.1](fonts/OFL.txt), so local and CI renders use the same font as the extension's first choice.
