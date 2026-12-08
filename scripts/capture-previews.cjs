const { chromium } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch({headless: true});
  try {
    await fs.mkdir('docs/screenshots', {recursive:true});
    const page = await browser.newPage({viewport:{width:460,height:884}, deviceScaleFactor:2, reducedMotion:'reduce'});
    for (const name of ['idle','preparing','prepared','recovery']) {
      await page.goto(pathToFileURL(path.resolve('docs/preview-source', name + '.html')).href, {waitUntil:'load'});
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({path:'docs/screenshots/'+name+'.png', animations:'disabled'});
    }
    const readme = await fs.readFile('README.md','utf8');
    const gallery = '## Extension preview\n\nOriginal v0.4-era Stitch design exports, rendered with demo data. These are design previews, not proof of the planned MCP gateway or dashboard.\n\n| Ready | Preparing | Prepared | Recovery |\n|:---:|:---:|:---:|:---:|\n| <img src="docs/screenshots/idle.png" width="210" alt="Idle manual prompt composer"> | <img src="docs/screenshots/preparing.png" width="210" alt="Native reference preparation"> | <img src="docs/screenshots/prepared.png" width="210" alt="Prepared draft awaiting manual submission"> | <img src="docs/screenshots/recovery.png" width="210" alt="Stopped job and recovery actions"> |\n\n';
    if (!readme.includes('## Intended workflow')) throw Error('README anchor missing');
    const next = readme.includes('## Extension preview') ? readme.replace(/## Extension preview[\s\S]*?(?=## Intended workflow)/,gallery) : readme.replace('## Intended workflow',gallery+'## Intended workflow');
    await fs.writeFile('README.md',next);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
