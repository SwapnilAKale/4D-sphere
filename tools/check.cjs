// Headless checks + screenshots + OG image for the explainer.
// Usage: NODE_PATH=<dir with playwright in node_modules> node tools/check.cjs [--og] [--serve]
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'screenshots');
const PORT = 8765;
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css', '.md': 'text/markdown' };

function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, resp) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) { resp.writeHead(404); return resp.end('not found'); }
      resp.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(resp);
    }).listen(PORT, () => res(srv));
  });
}

const LAUNCH = { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] };
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function scrollThrough(page) {
  await page.evaluate(async () => {
    const step = innerHeight * 0.7;
    for (let y = 0; y < document.body.scrollHeight; y += step) { scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); }
    scrollTo(0, 0);
  });
}

async function layoutChecks(page, tag) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const over = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.sr-only') || el.classList.contains('skip') || el.closest('svg[width="0"]')) continue;
      const b = el.getBoundingClientRect();
      if (b.width && (b.right > vw + 1 || b.left < -1)) over.push(`${el.tagName.toLowerCase()}.${el.className}`.slice(0, 60));
    }
    const overlaps = [];
    for (const group of document.querySelectorAll('.row, .stops, .ladder li, .hero, .defs')) {
      const kids = [...group.children].filter(k => k.offsetParent && !k.classList.contains('sr-only'));
      for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left), iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 1 && iy > 1) overlaps.push(`${kids[i].className || kids[i].tagName} × ${kids[j].className || kids[j].tagName}`);
      }
    }
    // small tap targets
    const small = [...document.querySelectorAll('button, input')].filter(e => e.offsetParent && !e.closest('.sr-only')).map(e => e.getBoundingClientRect()).filter(b => b.height < 24 || b.width < 24).length;
    return { scrollW: document.documentElement.scrollWidth, vw, over: [...new Set(over)].slice(0, 8), overlaps: overlaps.slice(0, 8), small };
  });
  ok(`[${tag}] no horizontal scroll`, r.scrollW <= r.vw, `scrollWidth ${r.scrollW} vs ${r.vw}`);
  ok(`[${tag}] nothing pokes past the viewport`, r.over.length === 0, r.over.join(', '));
  ok(`[${tag}] no overlapping siblings`, r.overlaps.length === 0, r.overlaps.join(', '));
  ok(`[${tag}] tap targets >= 24px`, r.small === 0, `${r.small} small`);
}

async function run(browser, { tag, width, height, mobile, scheme = 'light', motion = 'no-preference', interact = true }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: !!mobile, hasTouch: !!mobile, colorScheme: scheme, reducedMotion: motion });
  const page = await ctx.newPage();
  const errors = [];
  const envNotes = [];
  page.on('console', m => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    // Headless SwiftShader prints this perf note for any WebGL canvas (a bare clear-only page does it too); not from page code.
    if (/GL Driver Message .*ReadPixels/.test(m.text())) { envNotes.push(m.text()); return; }
    errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', r => errors.push('requestfailed: ' + r.url()));
  page.on('response', r => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
  await scrollThrough(page);
  await page.waitForFunction(() => window.__toysReady, null, { timeout: 20000 }).catch(() => {});
  const ready = await page.evaluate(() => window.__toysReady);
  ok(`[${tag}] 3D toys started`, ready === true, String(ready));
  await layoutChecks(page, tag);

  if (interact && ready === true) {
    const toy1 = page.locator('[data-toy=stretch]');
    await toy1.scrollIntoViewIfNeeded();
    const before = await page.inputValue('#r1');
    const box = await toy1.locator('.stage').boundingBox();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    const after = await page.inputValue('#r1');
    ok(`[${tag}] drag morphs toy 1`, +after > +before, `${before} → ${after}`);
    // keyboard: switch + slider
    const sw = toy1.locator('[data-switch=heat]');
    await sw.focus(); await page.keyboard.press('Space');
    ok(`[${tag}] kink switch works by keyboard`, (await sw.getAttribute('aria-checked')) === 'true');
    await page.focus('#r1'); await page.keyboard.press('ArrowRight');
    ok(`[${tag}] slider works by keyboard`, +(await page.inputValue('#r1')) === +after + 1);
    // crease numbers
    const deg = await page.evaluate(async () => {
      const [a, b] = [...window.__toys.values()];
      const out = {};
      for (const [k, t] of [['sphere', 0], ['cube', 1], ['mid', 0.5], ['potato', 2]]) { b.smooth = true; b.setT(t, true); out['smooth-' + k] = Math.round(b.maxDeg); b.smooth = false; b.setT(t, true); out['kinked-' + k] = Math.round(b.maxDeg); }
      b.smooth = true; b.setT(1, true);
      return out;
    });
    console.log('      crease degrees:', JSON.stringify(deg));
    ok(`[${tag}] smooth route stays under kink threshold`, deg['smooth-sphere'] < 30 && deg['smooth-cube'] < 30 && deg['smooth-mid'] < 30 && deg['smooth-potato'] < 30);
    ok(`[${tag}] kinked route shows a kink at the cube`, deg['kinked-cube'] > 60);
    await page.evaluate(() => scrollTo(0, 0));
  }
  await page.waitForTimeout(300);
  // Console check covers load + interaction. The screenshot steps below stretch the viewport to the full page
  // height (e.g. 1440x5900), which can make headless SwiftShader log a framebuffer note; those are reported separately.
  ok(`[${tag}] zero console errors/warnings`, errors.length === 0, errors.join(' | '));
  if (envNotes.length) console.log(`      (ignored ${envNotes.length} SwiftShader ReadPixels perf note(s) from headless software GL)`);
  const before = errors.length;
  const file = path.join(OUT, `page-${tag}.png`);
  // grow the viewport to the full page so the screenshot isn't stitched (mobile stitching can repeat content)
  const fullH = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width, height: fullH });
  await page.waitForTimeout(400);
  await page.screenshot({ path: file, scale: 'css' });
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(200);
  // toy close-ups
  if (ready === true) for (const [i, name] of [[0, 'toy1'], [1, 'toy2']]) {
    const el = page.locator('[data-toy]').nth(i);
    await el.scrollIntoViewIfNeeded(); await page.waitForTimeout(250);
    await el.screenshot({ path: path.join(OUT, `${name}-${tag}.png`) });
  }
  if (errors.length > before) console.log(`      note: during screenshot capture only: ${errors.slice(before).join(' | ')}`);
  await ctx.close();
}

async function makeOG(browser) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
  await page.evaluate(() => window.__startAllToys());
  await page.addStyleTag({ content: 'html,body{background:transparent!important} body *{visibility:hidden!important} [data-toy=stretch] canvas{visibility:visible!important} .stage{height:600px!important;width:600px!important;background:none!important}' });
  const toy = page.locator('[data-toy=stretch]');
  await toy.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const t = [...window.__toys.values()][0];
    t.el.querySelector('[data-switch=heat]').click();
    t.spinning = false; t.mesh.rotation.set(0.5, -0.72, 0.05); t.setT(0.9, true);
    t.resize(); t.renderer.render(t.scene, t.camera);
  });
  await page.waitForTimeout(400);
  await toy.locator('canvas').screenshot({ path: path.join(ROOT, 'tools', 'og-toy.png'), omitBackground: true });
  await ctx.close();
  const c2 = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const p2 = await c2.newPage();
  await p2.goto(`http://localhost:${PORT}/tools/og.html`, { waitUntil: 'load' });
  await p2.screenshot({ path: path.join(ROOT, 'og.png') });
  await c2.close();
  console.log('OG image written to og.png');
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  if (process.argv.includes('--serve')) { console.log(`serving on http://localhost:${PORT}/`); return; }
  const browser = await chromium.launch(LAUNCH);
  try {
    if (process.argv.includes('--og')) await makeOG(browser);
    await run(browser, { tag: '390', width: 390, height: 844, mobile: true });
    await run(browser, { tag: '1440', width: 1440, height: 900 });
    await run(browser, { tag: '390-dark-reduced', width: 390, height: 844, mobile: true, scheme: 'dark', motion: 'reduce', interact: false });
  } finally { await browser.close(); srv.close(); }
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
})();
