import { isTV } from './input';

/**
 * Keeps the TV app current. The app shows this site, so a push to GitHub reaches it once Cloudflare
 * has deployed; but a TV app stays open for days, so it has to notice. Every build writes its id to
 * /version.json (vite.config.ts), and a page running another id reloads itself, only when nobody
 * would mind: never in the player, a dialog or a text field, and not right after a key press.
 */

const CHECK_MS = 10 * 60_000;
/** No key pressed for this long counts as nobody using it. */
const IDLE_MS = 45_000;
const TRIED = 'finnhub:updated-to';

export const BUILD_ID: string = __BUILD_ID__;

let lastKey = 0;

/** The deployed build's id, or null when it cannot be told (offline, or a dev server). */
export async function deployedBuild(): Promise<string | null> {
  try {
    const res = await fetch('/version.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const id: unknown = (await res.json())?.build;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

function busy() {
  const a = document.activeElement;
  return (
    location.pathname.startsWith('/watch/') ||
    !!document.querySelector('dialog[open]') ||
    (a instanceof HTMLInputElement && !a.readOnly) ||
    performance.now() - lastKey < IDLE_MS
  );
}

/** Reload into `build`, once: if the page that comes back is still old (a cache on the way), do not loop. */
export function updateTo(build: string) {
  try {
    if (sessionStorage.getItem(TRIED) === build) return;
    sessionStorage.setItem(TRIED, build);
  } catch {
    return; // nowhere to remember the attempt, so a loop could not be ruled out
  }
  location.reload();
}

/** Start checking. Call once at startup. */
export function initUpdates() {
  // After a deploy, a page that was already open can ask for a file the new build no longer has.
  window.addEventListener('vite:preloadError', (e) => {
    void deployedBuild().then((id) => id && id !== BUILD_ID && updateTo(id));
    if (import.meta.env.DEV) console.warn(e);
  });

  if (!isTV() || import.meta.env.DEV) return;
  window.addEventListener('keydown', () => (lastKey = performance.now()), { capture: true, passive: true });
  let waiting: string | null = null;
  const check = async () => {
    const id = await deployedBuild();
    waiting = id && id !== BUILD_ID ? id : null;
    apply();
  };
  const apply = () => {
    if (waiting && !busy()) updateTo(waiting);
  };
  window.setInterval(check, CHECK_MS);
  window.setInterval(apply, 15_000);
  // Opened, or back from another TV app: the moment when a reload is least noticed.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    lastKey = -IDLE_MS;
    void check();
  });
  lastKey = -IDLE_MS;
  void check();
}
