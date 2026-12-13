// Renders the README and Chrome Web Store images in docs/store/ from the static
// templates in store/templates/ and the real extension and dashboard UI in the
// generated Pages demos. Run with `pnpm store:screenshots`.
//
// Needs the lockfile-pinned Playwright in docs/preview-source:
//   npm ci --prefix docs/preview-source --ignore-scripts
//   docs/preview-source/node_modules/.bin/playwright install chromium
// or set STORE_CHROMIUM_PATH to an installed Chromium or Chrome executable.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const fixedTime = new Date('2026-01-15T10:30:00Z');
const templates = new URL('store/templates/', root);
const demos = new URL('site/demos/', root);
const output = new URL('docs/store/', root);

const images = [
  { template: 't1-hero', file: 'screenshot-1.png', width: 1280, height: 800 },
  { template: 't2-in-the-browser', file: 'screenshot-2.png', width: 1280, height: 800 },
  { template: 't3-feature-callouts', file: 'screenshot-3.png', width: 1280, height: 800 },
  { template: 't4-output-showcase', file: 'screenshot-4.png', width: 1280, height: 800 },
  { template: 't5-states', file: 'screenshot-5.png', width: 1280, height: 800 },
  { template: 'p1-small-promo-tile', file: 'promo-small.png', width: 440, height: 280 },
  { template: 'p2-marquee', file: 'promo-marquee.png', width: 1400, height: 560 }
];

function loadPlaywright() {
  const require = createRequire(new URL('docs/preview-source/package.json', root));
  try {
    return require('playwright');
  } catch {
    throw new Error('Playwright is missing. Run: npm ci --prefix docs/preview-source --ignore-scripts && ' +
      'docs/preview-source/node_modules/.bin/playwright install chromium');
  }
}

// Allow only local files; the templates and demos must render without a network.
async function offline(page) {
  await page.route('**/*', route => {
    const url = route.request().url();
    return url.startsWith('file:') || url.startsWith('data:') ? route.continue() : route.abort();
  });
}

// Resolves once the DOM has not changed for `quietMs`. The dashboard's
// one-second uptime and countdown tickers do not count.
async function settle(page, quietMs = 1500, timeoutMs = 20000) {
  await page.evaluate(({ quietMs, timeoutMs }) => new Promise((resolve, reject) => {
    let timer;
    const ticker = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)
      ?.closest('[data-uptime], [data-countdown]');
    const observer = new MutationObserver(records => {
      if (records.every(record => ticker(record.target))) return;
      clearTimeout(timer);
      timer = setTimeout(done, quietMs);
    });
    const deadline = setTimeout(() => {
      observer.disconnect();
      reject(new Error('The page kept changing for ' + timeoutMs + ' ms.'));
    }, timeoutMs);
    function done() {
      observer.disconnect();
      clearTimeout(deadline);
      resolve();
    }
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    timer = setTimeout(done, quietMs);
  }), { quietMs, timeoutMs });
}

async function requireRoboto(page, where) {
  const loaded = await page.evaluate(async () => (await document.fonts.load('500 16px Roboto')).length > 0);
  if (!loaded) throw new Error('Roboto did not load in ' + where);
}

async function captureDemo(browser, fontCss, { demo, scenario, width, height, scrollTo, scrollTop }) {
  const page = await browser.newPage({
    viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce', bypassCSP: true,
    locale: 'en-US', timezoneId: 'UTC'
  });
  try {
    await offline(page);
    // A fixed clock keeps activity timestamps and "ago" labels identical between runs.
    await page.clock.setFixedTime(fixedTime);
    const url = new URL(demo + '.html?scenario=' + encodeURIComponent(scenario), demos);
    await page.goto(url.href, { waitUntil: 'load' });
    // The demos' CSP allows no fonts; bypassCSP lets the vendored Roboto in.
    // The scenario picker is demo-only chrome and is not part of the product.
    // The prompt box is shown at its minimum height (users can resize it to
    // this) so the activity rows fit in the smaller slots.
    await page.addStyleTag({
      content: fontCss + '\n.demo-bar{display:none!important}\n*{caret-color:transparent!important}\n' +
        '#prompt{height:132px!important}'
    });
    const selected = await page.evaluate(() => new URLSearchParams(location.search).get('scenario'));
    if (selected !== scenario) throw new Error('Unknown ' + demo + ' scenario: ' + scenario);
    await settle(page);
    // Scroll the panel as a user would: `data-scroll-top` puts that element at the
    // top of the slot (so panels side by side line up), `data-scroll-to` puts that
    // element at the bottom.
    await page.evaluate(({ toBottom, toTop }) => {
      document.activeElement?.blur();
      const find = selector => {
        const target = document.querySelector(selector);
        if (!target || !target.getClientRects().length) throw new Error('Nothing visible matches ' + selector);
        return target.getBoundingClientRect();
      };
      let top = 0;
      if (toTop) top = Math.max(0, window.scrollY + find(toTop).top - 12);
      else if (toBottom) top = Math.max(0, window.scrollY + find(toBottom).bottom - window.innerHeight + 6);
      window.scrollTo(0, top);
    }, { toBottom: scrollTo || null, toTop: scrollTop || null });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await requireRoboto(page, demo + '?scenario=' + scenario);
    return await page.screenshot({ animations: 'disabled', caret: 'hide' });
  } finally {
    await page.close();
  }
}

async function render(browser, fontCss, version, image) {
  const page = await browser.newPage({
    viewport: { width: image.width, height: image.height }, deviceScaleFactor: 1, reducedMotion: 'reduce'
  });
  try {
    await offline(page);
    await page.goto(new URL(image.template + '.html', templates).href, { waitUntil: 'load' });
    await page.evaluate(version => {
      for (const element of document.querySelectorAll('[data-version]')) element.textContent = 'v' + version;
    }, version);
    const slots = await page.$$eval('[data-demo]', elements => elements.map(element => ({
      demo: element.dataset.demo,
      scenario: element.dataset.scenario,
      scrollTo: element.dataset.scrollTo,
      scrollTop: element.dataset.scrollTop,
      width: element.clientWidth,
      height: element.clientHeight
    })));
    for (const [index, slot] of slots.entries()) {
      if (!Number.isInteger(slot.width) || !Number.isInteger(slot.height) || !slot.width || !slot.height) {
        throw new Error(image.template + ': slot ' + index + ' has no whole-pixel size.');
      }
      const shot = await captureDemo(browser, fontCss, slot);
      await page.evaluate(({ index, src }) => {
        const slot = document.querySelectorAll('[data-demo]')[index];
        const img = document.createElement('img');
        img.alt = '';
        img.src = src;
        slot.replaceChildren(img);
        return img.decode();
      }, { index, src: 'data:image/png;base64,' + shot.toString('base64') });
    }
    await page.evaluate(() => document.fonts.ready);
    await requireRoboto(page, image.template);
    const png = await page.screenshot({
      clip: { x: 0, y: 0, width: image.width, height: image.height }, animations: 'disabled'
    });
    return { png: toOpaqueRgbPng(png), slots };
  } finally {
    await page.close();
  }
}

function readPng(png) {
  if (png.toString('latin1', 1, 4) !== 'PNG') throw new Error('Not a PNG file.');
  const idat = [];
  let header;
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    at += length + 12;
  }
  return { ...header, data: idat.length ? inflateSync(Buffer.concat(idat)) : Buffer.alloc(0) };
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

// The Chrome Web Store wants 24-bit PNG without alpha. Chromium writes RGBA,
// so decode the screenshot, check that it is opaque, and write RGB.
function toOpaqueRgbPng(png) {
  const { width, height, depth, color, interlace, data } = readPng(png);
  const channels = { 2: 3, 6: 4 }[color];
  if (depth !== 8 || !channels || interlace) throw new Error('Unexpected screenshot PNG format.');
  const stride = width * channels;
  const rgb = Buffer.alloc(height * (width * 3 + 1));
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)];
    const line = Buffer.from(data.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? line[x - channels] : 0;
      const up = previous[x];
      const upLeft = x >= channels ? previous[x - channels] : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) throw new Error('Unknown PNG filter ' + filter);
      line[x] = (line[x] + add) & 0xff;
    }
    const target = y * (width * 3 + 1) + 1;
    for (let x = 0; x < width; x++) {
      if (channels === 4 && line[x * 4 + 3] !== 255) throw new Error('Screenshot has transparent pixels at ' + x + ',' + y + '.');
      line.copy(rgb, target + x * 3, x * channels, x * channels + 3);
    }
    previous = line;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rgb, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function checkImage(png, image) {
  const { width, height, depth, color } = readPng(png);
  if (width !== image.width || height !== image.height || depth !== 8 || color !== 2) {
    throw new Error(image.file + ' is ' + width + 'x' + height + ', depth ' + depth + ', color type ' + color +
      '; expected ' + image.width + 'x' + image.height + ' 24-bit RGB.');
  }
}

execFileSync(process.execPath, [fileURLToPath(new URL('scripts/generate-pages-demos.mjs', root))], { stdio: 'inherit' });

const { chromium } = loadPlaywright();
const { version } = JSON.parse(await readFile(new URL('apps/extension/manifest.json', root), 'utf8'));
const font = (await readFile(new URL('store/fonts/roboto-latin-wght-normal.woff2', root))).toString('base64');
const fontCss = '@font-face{font-family:Roboto;font-style:normal;font-weight:100 900;' +
  'src:url(data:font/woff2;base64,' + font + ') format("woff2")}';

await mkdir(output, { recursive: true });
// STORE_CHROMIUM_PATH can point at another local Chromium when Playwright's own
// download is unavailable; CI uses the pinned Playwright browser.
const browser = await chromium.launch({
  args: ['--allow-file-access-from-files'],
  executablePath: process.env.STORE_CHROMIUM_PATH || undefined
});
try {
  for (const image of images) {
    const { png, slots } = await render(browser, fontCss, version, image);
    checkImage(png, image);
    await writeFile(new URL(image.file, output), png);
    const filled = slots.map(slot => slot.demo + ':' + slot.scenario + ' ' + slot.width + 'x' + slot.height).join(', ');
    console.log('docs/store/' + image.file + ' ' + image.width + 'x' + image.height + (filled ? ' ← ' + filled : ''));
  }
} finally {
  await browser.close();
}
