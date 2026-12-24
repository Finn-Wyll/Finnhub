/**
 * TV checks: remote navigation, the player's controls and self-updating, at 1080p with a Samsung
 * user agent. Same setup as scripts/e2e.cjs (whose header explains it), and can run alongside it.
 * The self-update checks need a production build, and are skipped without one:
 *   VITE_TMDB_API_BASE=… VITE_TMDB_IMAGE_BASE=… VITE_TMDB_API_KEY=mock npx vite build --outDir /tmp/finnhub-build
 *   npx vite preview --outDir /tmp/finnhub-build --port 5175
 *   PREVIEW_URL=http://localhost:5175 node scripts/e2e-tv.cjs
 */
const { chromium } = require('playwright');
const base = process.env.BASE_URL || 'http://localhost:5173';
const preview = process.env.PREVIEW_URL;
const UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 9.0) AppleWebKit/537.36 (KHTML, like Gecko) 120.0.6099.5/9.0 TV Safari/537.36';
// The real embed reports `muted` inverted, so true here means sound is on. ?short plays the last seconds.
const EMBED = `<!doctype html><body style="background:#123"><script>
  let t = 1; const d = 1800;
  addEventListener('message', (m) => m.data === 'end' && (t = d - 20));
  const ev = (event) => parent.postMessage({ type: 'PLAYER_EVENT', data: { event, currentTime: t, duration: d, playing: true, muted: true } }, '*');
  setTimeout(() => { ev('play'); setInterval(() => { t += 1; ev('timeupdate'); }, 1000); }, 300);
</script></body>`;

let failed = 0;
const errs = [];
const assert = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};

(async () => {
  const b = await chromium.launch();
  const open = async (path, opts = {}) => {
    const c = await b.newContext({ userAgent: UA, viewport: { width: 1920, height: 1080 }, colorScheme: 'dark', ...opts });
    await c.route('https://vidfast.vc/**', (r) => r.fulfill({ contentType: 'text/html', body: EMBED }));
    await c.route('https://www.youtube-nocookie.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<html></html>' }));
    const p = await c.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto((opts.url || base) + path);
    const at = () => p.evaluate(() => { const a = document.activeElement; return a?.getAttribute('aria-label') || a?.getAttribute('href') || a?.textContent?.trim() || a?.tagName; });
    const row = () => p.evaluate(() => document.activeElement?.closest('section')?.getAttribute('aria-labelledby') ?? document.activeElement?.closest('header, [data-scroll-top]')?.tagName ?? null);
    const key = async (k, n = 1, gap = 220) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await p.waitForTimeout(gap); } };
    const until = (fn, arg) => p.waitForFunction(fn, arg).then(() => true, () => false);
    const back = () => p.evaluate(() => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009, bubbles: true, cancelable: true })));
    return { c, p, at, row, key, until, back };
  };
  const controls = () => document.querySelector('.player-edge-top')?.parentElement?.getAttribute('aria-hidden') === 'false';
  const noControls = () => document.querySelector('.player-edge-top')?.parentElement?.getAttribute('aria-hidden') === 'true';

  const browsing = async () => {
    const { c, p, at, row, key, until, back } = await open('/?app=tizen');
    assert(await until(() => document.activeElement?.hasAttribute('data-autofocus')), 'home starts on Play, with no press needed');
    const playHref = await at();
    await key('ArrowDown');
    assert((await row()) === 'trending-heading', 'one Down goes from the hero into the first row');
    await key('ArrowRight', 5);
    const card = await at();
    await key('ArrowDown');
    assert((await row()) === 'popular-movies-heading', 'Down goes straight to the next row (no heading or paging buttons in between)');
    await key('ArrowUp');
    assert((await at()) === card, 'coming back to a row returns to the same card');
    // Fast presses: the row must glide one way, never stop and jump back.
    const steady = p.evaluate(async () => {
      const rail = document.activeElement.closest('.rail');
      let last = rail.scrollLeft, backwards = 0;
      const end = performance.now() + 1500;
      while (performance.now() < end) { await new Promise(requestAnimationFrame); if (rail.scrollLeft < last - 0.5) backwards++; last = rail.scrollLeft; }
      return backwards === 0;
    });
    await key('ArrowRight', 8, 70);
    assert(await steady, 'fast presses scroll a row smoothly, without jumping back');
    await p.waitForTimeout(700);
    assert(await p.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.left > innerWidth * 0.05 && r.right < innerWidth * 0.95 && r.top > 90 && r.bottom < innerHeight; }), 'the focused card is fully inside the safe area');
    const from = await at();
    await key('Enter');
    assert(await until(() => location.pathname.startsWith('/title/') && document.activeElement?.hasAttribute('data-autofocus')), 'a title opens on its Play button');
    await back();
    assert(await until((h) => document.activeElement?.getAttribute('href') === h && document.activeElement.closest('[aria-labelledby="trending-heading"]'), from), 'Back returns to the card you came from');
    await key('ArrowUp');
    await key('ArrowUp');
    assert((await row()) === 'HEADER' && (await at()) === '/', 'Up reaches the top bar on the current tab');
    await p.waitForTimeout(700);
    assert((await p.evaluate(() => scrollY)) === 0, 'the top bar brings the page to the very top');
    await key('ArrowRight', 4);
    assert(await p.evaluate(() => document.activeElement?.id === 'nav-search' && document.activeElement.readOnly), 'passing the search box does not open the keyboard');
    await key('Enter');
    assert(await p.evaluate(() => document.activeElement?.id === 'nav-search' && !document.activeElement.readOnly), 'OK on the search box starts typing');
    await key('ArrowDown');
    await key('ArrowDown');
    await back();
    assert(await until((h) => document.activeElement?.getAttribute('href') === h, playHref), 'Back on the first page returns to its starting point');
    await c.close();
  };

  const lists = async () => {
    const { c, p, at, key, until, back } = await open('/title/tv/3003?app=tizen');
    await until(() => document.activeElement?.hasAttribute('data-autofocus') && document.querySelector('[data-ep] a'));
    await p.getByRole('button', { name: /^Season:/ }).focus();
    await key('ArrowDown');
    assert(/^\/watch\//.test(await at()), 'the season button does not trap the remote');
    await p.getByRole('button', { name: /^Season:/ }).focus();
    await key('Enter');
    await p.waitForTimeout(400);
    assert(/^Season 1/.test(await at()), 'the season list opens on the current season');
    await back();
    await until(() => !document.querySelector('dialog[open]'));
    assert(/^Season:/.test(await at()) && !p.url().includes('season='), 'Back closes the list and changes nothing');
    await key('Enter');
    await p.waitForTimeout(400);
    await key('ArrowDown');
    await key('Enter');
    assert((await until(() => location.search.includes('season=2'))) && (await until(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Season: Season 2'))), 'choosing a season applies it and returns to the button');
    assert((await p.locator('a[target="_blank"]').count()) === 0, 'no links that open another window');
    await c.close();
  };

  const player = async () => {
    const { c, p, at, key, until } = await open('/title/movie/1005');
    await until(() => document.activeElement?.hasAttribute('data-autofocus'));
    await key('Enter');
    assert(await until(controls), 'playing from a title page shows the controls at first');
    await p.waitForSelector('[aria-label="Pause"]');
    const began = Date.now();
    assert((await until(noControls)) && Date.now() - began < 5000, 'the controls then hide by themselves');
    await key('ArrowRight');
    assert((await p.evaluate(controls)) && (await at()) === 'Pause', 'any arrow brings them back, on Pause');
    for (let i = 0; i < 4; i++) await key(i % 2 ? 'ArrowLeft' : 'ArrowRight', 1, 1300);
    assert(await p.evaluate(controls), 'they stay up while the remote is being used');
    assert(await until(noControls), 'and hide again after it stops');
    await c.close();
  };

  const episodes = async () => {
    const { c, p, at, key, until, back } = await open('/title/tv/3003?app=tizen');
    await p.locator('a[href="/watch/tv/3003/1/2"]').focus();
    await key('Enter');
    await p.waitForSelector('[aria-label="Pause"]');
    await p.getByRole('button', { name: 'Episodes', exact: true }).focus();
    await key('Enter');
    assert(await until(() => document.activeElement?.getAttribute('aria-current') === 'true'), 'the episode list opens on the current episode');
    await key('ArrowLeft', 2);
    assert(await p.evaluate(() => !!document.activeElement?.closest('aside')), 'arrows stay inside the episode list');
    await back();
    assert(await until(() => document.activeElement?.getAttribute('aria-label') === 'Episodes'), 'Back closes it and returns to the Episodes button');
    await key('ArrowRight', 2);
    await key('Enter');
    await p.waitForTimeout(3600);
    assert(await p.evaluate(controls), 'an open menu keeps the controls up');
    await back();
    await p.waitForTimeout(400);
    assert((await at()) === 'Source', 'Back closes the menu and returns to its button');
    assert(await until(noControls), 'the controls hide after a menu closes');
    await p.frames().find((f) => f.url().startsWith('https://vidfast.vc/')).evaluate(() => postMessage('end', '*'));
    assert(await until(() => document.activeElement?.id === 'up-next'), 'Up Next takes focus when it appears over the video');
    await key('Enter');
    assert(await until(() => location.pathname === '/watch/tv/3003/1/3'), 'OK plays the next episode');
    await c.close();
  };

  const reducedMotion = async () => {
    const { c, p, key, until } = await open('/', { reducedMotion: 'reduce' });
    await until(() => document.activeElement?.hasAttribute('data-autofocus'));
    await key('ArrowDown', 1, 60);
    const y = await p.evaluate(() => scrollY);
    await p.waitForTimeout(400);
    assert(y > 0 && y === (await p.evaluate(() => scrollY)), 'reduced motion: the page moves at once, without gliding');
    await c.close();
  };

  const updating = async () => {
    if (!preview) return console.log('skip self-update checks (no PREVIEW_URL)');
    let live = null;
    let loads = 0;
    const watch = async (path) => {
      const s = await open('/settings', { url: preview });
      await s.c.route('**/version.json', (r) => (live ? r.fulfill({ json: { build: live } }) : r.continue()));
      s.p.on('load', () => loads++);
      await s.p.goto(preview + path);
      await s.p.waitForTimeout(800);
      return s;
    };
    const shown = (p) => p.evaluate(() => (Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }), document.dispatchEvent(new Event('visibilitychange'))));
    const a = await watch('/');
    loads = 0;
    await shown(a.p); await a.p.waitForTimeout(700);
    assert(loads === 0, 'update: nothing happens while the version is current');
    live = 'newer01';
    await shown(a.p); await a.p.waitForTimeout(1500);
    assert(loads === 1, 'update: a new version reloads the app');
    await shown(a.p); await a.p.waitForTimeout(1000);
    assert(loads === 1, 'update: it never reloads twice for the same version');
    await a.c.close();
    const w = await watch('/watch/movie/1005');
    loads = 0;
    await shown(w.p); await w.p.waitForTimeout(1500);
    assert(loads === 0, 'update: never during playback');
    await w.c.close();
  };

  for (const r of await Promise.allSettled([browsing(), lists(), player(), episodes(), reducedMotion(), updating()]))
    if (r.status === 'rejected') assert(false, `stopped early: ${String(r.reason?.message ?? r.reason).slice(0, 300)}`);
  assert(errs.length === 0, `no page errors ${JSON.stringify(errs)}`);
  await b.close();
  process.exit(failed ? 1 : 0);
})();
