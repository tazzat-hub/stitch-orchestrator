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
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
