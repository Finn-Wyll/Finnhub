import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { isTV } from '../lib/input';
import { stopGlides } from '../lib/glide';
import { focusStart, reveal } from '../lib/spatial';

/** What was focused on each history entry, as selectors: the elements are gone once you leave the page. */
const STORE = 'finnhub:tv-focus';
const remembered = new Map<string, string[]>(load());

/** Kept for the session, so the app updating itself (a reload) comes back to the same item. */
function load(): [string, string[]][] {
  try {
    return JSON.parse(sessionStorage.getItem(STORE) ?? '[]');
  } catch {
    return [];
  }
}
function remember(key: string, selectors: string[]) {
  remembered.delete(key);
  remembered.set(key, selectors);
  try {
    sessionStorage.setItem(STORE, JSON.stringify([...remembered].slice(-30)));
  } catch {
    /* private mode: remembered until the page reloads */
  }
}
/** How long to keep looking for the remembered item while its row loads. */
const RESTORE_MS = 4000;

function describe(el: Element): string[] {
  const href = el.getAttribute('href');
  const label = el.getAttribute('aria-label');
  const own = href ? `a[href="${CSS.escape(href)}"]` : el.id ? `#${CSS.escape(el.id)}` : label ? `[aria-label="${CSS.escape(label)}"]` : null;
  if (!own) return [];
  // The same title can sit in several rows, so look in its own row first.
  const section = el.closest('section[aria-labelledby]')?.getAttribute('aria-labelledby');
  const root = el.closest('header') ? 'header' : 'main';
  return [...(section ? [`section[aria-labelledby="${CSS.escape(section)}"] ${own}`] : []), `${root} ${own}`];
}

/**
 * TV focus across pages: something is always highlighted. A new page starts on its main action,
 * Back returns to the item you left from, and choosing a tab in the top bar leaves focus on that tab.
 * It steps aside as soon as the viewer presses a key.
 */
export function useTVFocus() {
  const { key, pathname } = useLocation();
  const action = useNavigationType();
  const keyRef = useRef(key);
  const path = useRef<string | null>(null);

  useEffect(() => {
    if (!isTV()) return;
    const onFocus = (e: FocusEvent) => {
      if (!(e.target instanceof Element) || e.target.id === 'main') return;
      const d = describe(e.target);
      if (d.length) remember(keyRef.current, d);
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, []);

  useEffect(() => {
    keyRef.current = key;
    // Filters and typing change the URL without changing the page: leave focus alone.
    if (path.current === pathname) return;
    path.current = pathname;
    const main = document.getElementById('main');
    if (!isTV()) {
      main?.focus({ preventScroll: true });
      return;
    }
    stopGlides();
    const back = action === 'POP' ? remembered.get(key) : undefined;
    if (!back && document.activeElement?.closest('header')) return;
    main?.focus({ preventScroll: true });

    const began = performance.now();
    let timer = 0;
    let settled = false;
    const stop = () => {
      settled = true;
      window.clearTimeout(timer);
    };
    const attempt = () => {
      const el = back?.map((s) => document.querySelector<HTMLElement>(s)).find(Boolean);
      if (el) {
        el.focus({ preventScroll: true });
        reveal(el, true);
        settled = true;
        return;
      }
      const waited = performance.now() - began;
      // A page's main action gets a moment to load before settling for whatever is first.
      const ready = !back && (document.querySelector('main [data-autofocus]') || (waited > 700 && !document.querySelector('main [aria-busy="true"]')));
      if ((ready || waited > RESTORE_MS) && focusStart()) {
        settled = true;
        return;
      }
      if (waited < RESTORE_MS * 3) timer = window.setTimeout(attempt, 60);
    };
    timer = window.setTimeout(attempt, 0);
    window.addEventListener('keydown', stop, { once: true, capture: true });
    return () => {
      // Interrupted before anything was focused (React re-running effects): let the next run start again.
      if (!settled) path.current = null;
      window.clearTimeout(timer);
      window.removeEventListener('keydown', stop, { capture: true });
    };
  }, [key, pathname, action]);
}
