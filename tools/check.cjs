// Headless checks, screenshots, FPS, clips and the OG image for the 4D experience.
// Usage: NODE_PATH=<dir with playwright in node_modules> node tools/check.cjs [--fps] [--clips] [--og] [--swiftshader] [--serve]
//   (default)      every mode at 390 and 1440: layout, gutters, tap targets, drag/touch/keyboard, picker, drawer,
//                  URL hash round-trip, pause when hidden, reduced motion, snapshot, WebGL fallback, console errors
//   --fps          FPS per mode at 390 with 4x CPU throttling (the GPU is not throttled: see the note it prints)
//   --clips        press Record in each mode and save the clips to media/clip-<mode>.<ext>
//   --og           render the Hopf mode to tools/og-art.png and compose og.png (1200x630) from tools/og.html
//   --swiftshader  software GL instead of the real GPU (slower; FPS numbers are then meaningless)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'screenshots');
const MEDIA = path.join(ROOT, 'media');
const PORT = 8765;
const URL0 = `http://localhost:${PORT}/`;
const MODES = ['hyper', 'slice', 'hopf', 'kink'];
const arg = (f) => process.argv.includes(f);
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css', '.md': 'text/markdown', '.mp4': 'video/mp4', '.webm': 'video/webm' };

function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, resp) => {
      let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
      if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { resp.writeHead(404); return resp.end('not found'); }
      resp.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(resp);
    }).listen(PORT, () => res(srv));
  });
}

const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
const SOFT = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'];
const LAUNCH = { args: arg('--swiftshader') ? SOFT : GPU };
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const info = (s) => console.log('      ' + s);

function watch(page) {
  const errors = [];
  page.on('console', m => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    if (/GL Driver Message .*ReadPixels/.test(m.text())) return; // SwiftShader perf note, not page code
    errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', r => errors.push('requestfailed: ' + r.url()));
  page.on('response', r => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  return errors;
}
const ready = (page) => page.waitForFunction(() => window.__app && window.__app.perf.frames > 5, null, { timeout: 20000 });
const getR = (page, m) => page.evaluate((m) => Array.from(window.__app.modes[m || window.__app.mode].R), m);
// rows 0-2 are the x, y, z axes; row 3 is w. A 3D turn (XZ, YZ planes) leaves row 3 alone; a 4D turn moves it.
const rowDiff = (a, b, rows) => Math.max(...rows.flatMap(r => [0, 1, 2, 3].map(c => Math.abs(a[r * 4 + c] - b[r * 4 + c]))));

async function layout(page, tag) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const vis = (el) => { if (!el || el.closest('[hidden]')) return false; const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return b.width > 0 && b.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
    const name = (el) => el.id ? '#' + el.id : (el.tagName.toLowerCase() + '.' + [...el.classList].join('.'));
    // the floating UI: every box that sits over the canvas
    const boxes = [...document.querySelectorAll('.brand, .actions .icon, #pickerBox, #insetBox, #caption, #tools-slice .range, #tools-kink .seg, #tools-kink .range, #statusChip, .pills')].filter(vis);
    const gut = boxes.map(el => { const b = el.getBoundingClientRect(); return { n: name(el), l: b.left, r: vw - b.right }; }).filter(g => g.l < 15.5 || g.r < 15.5);
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      if (boxes[i].contains(boxes[j]) || boxes[j].contains(boxes[i])) continue;
      const a = boxes[i].getBoundingClientRect(), b = boxes[j].getBoundingClientRect();
      const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left), iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ix > 1 && iy > 1) overlaps.push(`${name(boxes[i])} × ${name(boxes[j])}`);
    }
    const offscreen = boxes.filter(el => { const b = el.getBoundingClientRect(); return b.top < 0 || b.bottom > vh + 0.5; }).map(name);
    const small = [...document.querySelectorAll('button, input, canvas#picker, a.chip')].filter(vis).filter(el => !el.closest('#info'))
      .map(el => ({ n: name(el), b: el.getBoundingClientRect() })).filter(x => x.b.height < 24 || x.b.width < 24).map(x => `${x.n} ${Math.round(x.b.width)}x${Math.round(x.b.height)}`);
    const words = (document.querySelector('#caption').textContent.match(/\S+/g) || []).length;
    return { scrollW: document.documentElement.scrollWidth, vw, gut, overlaps, offscreen, small, words };
  });
  ok(`[${tag}] no horizontal scroll`, r.scrollW <= r.vw, `scrollWidth ${r.scrollW} vs ${r.vw}`);
  ok(`[${tag}] 16px side gutter`, r.gut.length === 0, r.gut.map(g => `${g.n} L${g.l.toFixed(0)} R${g.r.toFixed(0)}`).join(', '));
  ok(`[${tag}] UI boxes don't overlap`, r.overlaps.length === 0, r.overlaps.join(', '));
  ok(`[${tag}] UI fits on screen`, r.offscreen.length === 0, r.offscreen.join(', '));
  ok(`[${tag}] tap targets >= 24px`, r.small.length === 0, r.small.join(', '));
  return r.words;
}

// one-finger and two-finger touch drags through CDP (Playwright's touchscreen only taps)
async function touchDrag(page, cdp, fingers, from, delta, steps = 10) {
  const pts = (k) => fingers.map((f, i) => ({ x: from.x + f.x + delta.x * k / steps, y: from.y + f.y + delta.y * k / steps, id: i }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(0) });
  for (let k = 1; k <= steps; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(k) }); await page.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function run(browser, { tag, width, height, mobile }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 3 : 1, isMobile: !!mobile, hasTouch: !!mobile, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = watch(page);
  await page.goto(URL0, { waitUntil: 'load' });
  await ready(page);
  const t = await page.evaluate(() => ({ first: Math.round(window.__app.perf.firstFrame), nav: Math.round(performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd || 0) }));
  // DOMContentLoaded waits for the module scripts, i.e. Three.js from the CDN; what follows is the app's own start-up.
  ok(`[${tag}] first 4D frame within 400 ms of the scripts arriving`, t.first > 0 && t.first - t.nav < 400, `${t.first - t.nav} ms`);
  info(`first frame ${t.first} ms after navigation (${t.nav} ms of it waiting on the CDN this run; the target is under 2 s)`);
  ok(`[${tag}] opens in Hypersphere mode`, (await page.evaluate(() => window.__app.mode)) === 'hyper');

  // every mode: screenshot + layout + FPS sample
  for (const m of MODES) {
    await page.locator(`.pill[data-mode=${m}]`).click();
    await page.waitForTimeout(m === 'hopf' ? 2800 : 1600);
    const words = await layout(page, `${tag} ${m}`);
    const fps = await page.evaluate(() => window.__app.perf.fps);
    info(`${m}: caption ${words} words, ${fps} fps, bloom ${await page.evaluate(() => window.__app.bloomOn())}`);
    await page.screenshot({ path: path.join(OUT, `${m}-${tag}.png`) });
  }

  // drag in Hypersphere: plain drag = 3D turn, Shift-drag / two fingers = turn through w
  await page.locator('.pill[data-mode=hyper]').click(); await page.waitForTimeout(300);
  const c = { x: width / 2, y: height * 0.45 };
  let a = await getR(page, 'hyper');
  if (mobile) {
    const cdp = await ctx.newCDPSession(page);
    await touchDrag(page, cdp, [{ x: 0, y: 0 }], c, { x: 90, y: 30 });
    let b = await getR(page, 'hyper');
    ok(`[${tag}] one-finger drag turns it in 3D`, rowDiff(a, b, [0, 1, 2]) > 0.1 && rowDiff(a, b, [3]) < 0.03, `xyz Δ${rowDiff(a, b, [0, 1, 2]).toFixed(2)}, w Δ${rowDiff(a, b, [3]).toFixed(3)}`);
    a = b;
    await touchDrag(page, cdp, [{ x: -40, y: 0 }, { x: 40, y: 0 }], c, { x: 80, y: 0 });
    b = await getR(page, 'hyper');
    ok(`[${tag}] two-finger drag turns it through the 4th dimension`, rowDiff(a, b, [3]) > 0.1, `w Δ${rowDiff(a, b, [3]).toFixed(2)}`);
  } else {
    await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x + 120, c.y + 40, { steps: 10 }); await page.mouse.up();
    let b = await getR(page, 'hyper');
    ok(`[${tag}] drag turns it in 3D`, rowDiff(a, b, [0, 1, 2]) > 0.1 && rowDiff(a, b, [3]) < 0.03, `xyz Δ${rowDiff(a, b, [0, 1, 2]).toFixed(2)}, w Δ${rowDiff(a, b, [3]).toFixed(3)}`);
    a = b;
    await page.keyboard.down('Shift'); await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x + 120, c.y, { steps: 10 }); await page.mouse.up(); await page.keyboard.up('Shift');
    b = await getR(page, 'hyper');
    ok(`[${tag}] Shift-drag turns it through the 4th dimension`, rowDiff(a, b, [3]) > 0.1, `w Δ${rowDiff(a, b, [3]).toFixed(2)}`);
  }

  // keyboard
  await page.focus('#gl');
  await page.keyboard.press('3');
  ok(`[${tag}] key 3 switches to Hopf`, (await page.evaluate(() => window.__app.mode)) === 'hopf');
  a = await getR(page, 'hopf'); await page.keyboard.press('Shift+ArrowRight'); let b = await getR(page, 'hopf');
  ok(`[${tag}] Shift+Arrow turns through w`, rowDiff(a, b, [3]) > 0.05, `w Δ${rowDiff(a, b, [3]).toFixed(2)}`);
  ok(`[${tag}] pills say which mode is on`, (await page.getAttribute('.pill[data-mode=hopf]', 'aria-pressed')) === 'true');

  // Hopf picker: a tap adds a highlighted fiber, the × clears them
  const pb = await page.locator('#picker').boundingBox();
  if (mobile) await page.touchscreen.tap(pb.x + pb.width * 0.55, pb.y + pb.height * 0.45); else await page.mouse.click(pb.x + pb.width * 0.55, pb.y + pb.height * 0.45);
  const n1 = await page.evaluate(() => window.__app.modes.hopf.custom.length);
  ok(`[${tag}] tapping the picker adds a circle`, n1 === 1, `${n1} custom fibers`);
  await page.locator('#clearFibers').click();
  ok(`[${tag}] clear button removes them`, (await page.evaluate(() => window.__app.modes.hopf.custom.length)) === 0);

  // slice slider by keyboard
  await page.keyboard.press('2');
  const s0 = await page.evaluate(() => window.__app.modes.slice.s);
  await page.focus('#sliceRange'); await page.keyboard.press('ArrowRight');
  const s1 = await page.evaluate(() => window.__app.modes.slice.s);
  ok(`[${tag}] slice slider moves w`, Math.abs(s1 - s0) > 0.001, `${s0.toFixed(2)} → ${s1.toFixed(2)}`);
  const vt = await page.getAttribute('#sliceRange', 'aria-valuetext');
  ok(`[${tag}] slice slider has a spoken value`, /radius|misses/.test(vt || ''), vt);

  // kink route toggle
  await page.locator('.pill[data-mode=kink]').click();
  await page.locator('[data-route=smooth]').click();
  ok(`[${tag}] Smooth route toggle`, (await page.evaluate(() => window.__app.modes.kink.smooth)) === 1 && (await page.getAttribute('[data-route=smooth]', 'aria-pressed')) === 'true');

  // drawer: opens, takes focus, Esc closes and gives focus back; the status chip jumps to the status table
  await page.locator('#infoBtn').click(); await page.waitForTimeout(400);
  const d1 = await page.evaluate(() => ({ open: document.querySelector('#info').classList.contains('open'), focus: document.activeElement?.id, inView: (() => { const b = document.querySelector('#info').getBoundingClientRect(); return b.left >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1; })() }));
  ok(`[${tag}] info drawer opens on screen with focus inside`, d1.open && d1.focus === 'infoClose' && d1.inView, JSON.stringify(d1));
  await page.screenshot({ path: path.join(OUT, `drawer-${tag}.png`) });
  await page.keyboard.press('Escape'); await page.waitForTimeout(350);
  const d2 = await page.evaluate(() => ({ open: document.querySelector('#info').classList.contains('open'), focus: document.activeElement?.id }));
  ok(`[${tag}] Esc closes it and returns focus`, !d2.open && d2.focus === 'infoBtn', JSON.stringify(d2));
  await page.locator('#statusChip').click(); await page.waitForTimeout(900);
  const st = await page.evaluate(() => { const h = document.querySelector('#status').getBoundingClientRect(), p = document.querySelector('#info .dbody').getBoundingClientRect(); return h.top >= p.top - 2 && h.top < p.top + p.height * 0.5; });
  ok(`[${tag}] status chip opens the drawer at the verification table`, st);
  await page.keyboard.press('Escape'); await page.waitForTimeout(350);

  // URL hash round-trip
  await page.waitForTimeout(900);
  const hash = await page.evaluate(() => location.hash);
  const p2 = await ctx.newPage(); const e2 = watch(p2);
  await p2.goto(URL0 + hash, { waitUntil: 'load' }); await ready(p2);
  const q = new URLSearchParams(hash.slice(1)), want = q.get('r').split(',').map(Number);
  const got = await getR(p2, 'kink'), st2 = await p2.evaluate(() => ({ mode: window.__app.mode, smooth: window.__app.modes.kink.smooth }));
  ok(`[${tag}] URL hash restores mode, route and rotation`, st2.mode === 'kink' && st2.smooth === 1 && Math.max(...want.map((v, i) => Math.abs(v - got[i]))) < 0.01, `${hash.slice(0, 48)}…`);
  await p2.close(); errors.push(...e2);

  // pause when the tab is hidden
  const f0 = await page.evaluate(async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise(r => setTimeout(r, 100)); const a = window.__app.perf.frames;
    await new Promise(r => setTimeout(r, 600)); const b = window.__app.perf.frames;
    delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
    await new Promise(r => setTimeout(r, 300)); return { hidden: b - a, after: window.__app.perf.frames - b };
  });
  ok(`[${tag}] rendering pauses while the tab is hidden`, f0.hidden === 0 && f0.after > 5, `${f0.hidden} frames hidden, ${f0.after} after return`);

  // snapshot button: a 1200x675 PNG
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.locator('#snapBtn').click()]);
  const snap = path.join(OUT, `snapshot-${tag}.png`); await dl.saveAs(snap);
  const hd = fs.readFileSync(snap); const sw = hd.readUInt32BE(16), sh = hd.readUInt32BE(20);
  ok(`[${tag}] snapshot saves a 1200x675 PNG`, sw === 1200 && sh === 675, `${dl.suggestedFilename()} ${sw}x${sh}`);

  await page.waitForTimeout(300);
  ok(`[${tag}] zero console errors/warnings`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function reduced(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  const page = await ctx.newPage(); const errors = watch(page);
  await page.goto(URL0, { waitUntil: 'load' }); await ready(page);
  const a = await getR(page, 'hyper'); await page.waitForTimeout(4500); const b = await getR(page, 'hyper');
  ok('[reduced motion] no auto-rotation', rowDiff(a, b, [0, 1, 2, 3]) < 1e-6);
  const cdp = await ctx.newCDPSession(page);
  await touchDrag(page, cdp, [{ x: 0, y: 0 }], { x: 195, y: 380 }, { x: 80, y: 0 });
  ok('[reduced motion] still draggable', rowDiff(b, await getR(page, 'hyper'), [0, 1, 2]) > 0.1);
  ok('[reduced motion] zero console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function noWebGL() {
  const b = await chromium.launch({ args: ['--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] });
  const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  const bad = []; page.on('pageerror', e => bad.push(e.message));
  await page.goto(URL0, { waitUntil: 'load' }); await page.waitForTimeout(800);
  const r = await page.evaluate(() => ({ nogl: document.body.classList.contains('nogl'), src: document.querySelector('#fallback source')?.getAttribute('src') }));
  const exists = r.src && fs.existsSync(path.join(ROOT, r.src));
  ok('[no WebGL] shows the looping Hopf video instead', r.nogl && exists && bad.length === 0, `${r.src} ${exists ? 'exists' : 'MISSING'}${bad.length ? ' | ' + bad.join(' | ') : ''}`);
  await page.screenshot({ path: path.join(OUT, 'fallback-390.png') });
  await b.close();
}

async function fpsThrottled(browser) {
  console.log('\nFPS at 390x844 (DPR 3, touch), CPU throttled 4x. GPU is this machine\'s, not a phone\'s: treat as a CPU-side check.');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage(); const errors = watch(page);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(URL0, { waitUntil: 'load' }); await ready(page);
  const rows = [];
  for (const m of MODES) {
    await page.evaluate((m) => window.__app.setMode(m, { instant: true }), m);
    await page.waitForTimeout(7000);
    const h = await page.evaluate(() => window.__app.perf.history.slice(-5));
    const med = [...h].sort((x, y) => x - y)[Math.floor(h.length / 2)];
    const q = await page.evaluate(() => ({ dpr: window.__app.perf.dpr(), bloom: window.__app.bloomOn(), hopf: window.__app.Q.hopfDensity }));
    rows.push({ mode: m, median: med, min: Math.min(...h), ...q });
    ok(`[fps 4x CPU] ${m} ≥ 50 fps`, med >= 50, `median ${med}, min ${Math.min(...h)} (last 5 s), dpr ${q.dpr}, bloom ${q.bloom}`);
  }
  ok('[fps 4x CPU] zero console errors', errors.length === 0, errors.join(' | '));
  fs.writeFileSync(path.join(OUT, 'fps.json'), JSON.stringify(rows, null, 2));
  await ctx.close();
}

async function clips(browser) {
  fs.mkdirSync(MEDIA, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage(); const errors = watch(page);
  await page.goto(URL0, { waitUntil: 'load' }); await ready(page);
  await page.waitForFunction(() => window.__app.bloomOn(), null, { timeout: 8000 }).catch(() => {});
  for (const m of MODES) {
    await page.locator(`.pill[data-mode=${m}]`).click(); await page.waitForTimeout(600);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#recBtn').click()]);
    const name = dl.suggestedFilename(), ext = path.extname(name);
    const file = path.join(MEDIA, `clip-${m}${ext}`); await dl.saveAs(file);
    ok(`[clips] Record button saved ${path.relative(ROOT, file)}`, fs.statSync(file).size > 100000, `${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
    await page.waitForTimeout(800);
  }
  ok('[clips] zero console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

async function makeOG(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(URL0 + '#m=hopf', { waitUntil: 'load' }); await ready(page);
  await page.waitForFunction(() => window.__app.bloomOn(), null, { timeout: 8000 }).catch(() => {});
  const png = await page.evaluate(() => {
    window.__app.perf.hold = true;
    window.__app.cineFrame(0.25); // a moment from the Hopf preset: every ring revealed, nested tori side-on
    return window.__app.renderStill(900, 630, false).toDataURL('image/png');
  });
  fs.writeFileSync(path.join(ROOT, 'tools', 'og-art.png'), Buffer.from(png.split(',')[1], 'base64'));
  await ctx.close();
  const c2 = await browser.newContext({ viewport: { width: 1200, height: 630 } });
  const p2 = await c2.newPage();
  await p2.goto(URL0 + 'tools/og.html', { waitUntil: 'load' }); await p2.waitForTimeout(300);
  await p2.screenshot({ path: path.join(ROOT, 'og.png') });
  await c2.close();
  console.log('OG image written to og.png');
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  if (arg('--serve')) { console.log(`serving on ${URL0}`); return; }
  const browser = await chromium.launch(LAUNCH);
  try {
    if (arg('--og')) await makeOG(browser);
    if (arg('--clips')) await clips(browser);
    if (arg('--fps')) await fpsThrottled(browser);
    if (!arg('--og') && !arg('--clips') && !arg('--fps')) {
      await run(browser, { tag: '390', width: 390, height: 844, mobile: true });
      await run(browser, { tag: '1440', width: 1440, height: 900 });
      await reduced(browser);
      await noWebGL();
    }
  } finally { await browser.close(); srv.close(); }
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
})();
