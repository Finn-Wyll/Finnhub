import { isTV } from './input';

/**
 * Spatial navigation for D-pad remotes (and arrow-key users): an arrow key moves
 * focus to the nearest focusable element in that direction. It only acts when an
 * interactive element already has focus (on a TV also from nothing, to get
 * started), never inside text fields, sliders or selects, and not where a region
 * opts out with data-spatial="off" (the desktop player, whose arrows skip).
 */

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Dir = 'up' | 'down' | 'left' | 'right';
const KEYS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

function visible(el: HTMLElement) {
  if (el.closest('[inert], [aria-hidden="true"], [hidden]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  // Parked above the document, like the skip link until it is focused.
  if (r.bottom + window.scrollY <= 0) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.pointerEvents !== 'none' && parseFloat(cs.opacity) > 0.05;
}

/** Where focus may go: an open modal dialog traps it, otherwise the whole page. */
function scope(): ParentNode {
  const modal = document.querySelector<HTMLElement>('dialog[open], [aria-modal="true"]');
  return modal ?? document;
}

/**
 * Whether the focused element needs this arrow key itself. Text fields keep left/right
 * while the caret can still move that way, but up/down always leave them (otherwise a
 * remote could never get out of a search box). Ranges and selects keep every arrow.
 */
function keepsArrow(el: Element | null, dir: Dir) {
  if (!el) return false;
  if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    // Sliders keep left/right (to change the value); up/down leave them, or a remote would be stuck.
    if (el.type === 'range') return dir === 'left' || dir === 'right';
    if (['button', 'submit', 'checkbox', 'radio', 'reset'].includes(el.type)) return false;
    if (dir === 'up' || dir === 'down') return false;
    try {
      const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
      const atEnd = el.selectionStart === el.value.length;
      return dir === 'left' ? !atStart : !atEnd;
    } catch {
      return true; // input types without a caret API (email, number): leave them alone
    }
  }
  return (el as HTMLElement).isContentEditable;
}

function score(from: DOMRect, to: DOMRect, dir: Dir): number | null {
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  const tx = to.left + to.width / 2;
  const ty = to.top + to.height / 2;
  let primary: number;
  let ortho: number;
  let overlap: boolean;
  switch (dir) {
    case 'right':
      if (to.left < from.right - 4 && tx <= fx + 4) return null;
      if (tx <= fx) return null;
      primary = Math.max(0, to.left - from.right);
      ortho = Math.abs(ty - fy);
      overlap = to.top < from.bottom && to.bottom > from.top;
      break;
    case 'left':
      if (tx >= fx) return null;
      primary = Math.max(0, from.left - to.right);
      ortho = Math.abs(ty - fy);
      overlap = to.top < from.bottom && to.bottom > from.top;
      break;
    case 'down':
      if (ty <= fy || to.top < from.bottom - 4) return null;
      primary = Math.max(0, to.top - from.bottom);
      ortho = Math.abs(tx - fx);
      overlap = to.left < from.right && to.right > from.left;
      break;
    case 'up':
      if (ty >= fy || to.bottom > from.top + 4) return null;
      primary = Math.max(0, from.top - to.bottom);
      ortho = Math.abs(tx - fx);
      overlap = to.left < from.right && to.right > from.left;
      break;
  }
  // Sideways moves stay on the same row (or nothing happens, as on TV apps); vertical moves go to
  // the nearest row, preferring what lines up with where you are.
  const horizontal = dir === 'left' || dir === 'right';
  if (horizontal && !overlap) return null;
  return primary + ortho * (horizontal ? 2 : 0.6) + (overlap ? 0 : 400);
}

function candidates(): HTMLElement[] {
  return [...scope().querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
}

export function moveFocus(dir: Dir): boolean {
  const current = document.activeElement as HTMLElement | null;
  const all = candidates();
  let target: HTMLElement | undefined;
  if (!current || current === document.body || !all.includes(current)) {
    // Nothing focused yet: start with the first control in view, preferring page content over the nav.
    const inView = all.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight;
    });
    target = inView.find((el) => el.closest('main')) ?? inView[0] ?? all[0];
  } else {
    const from = current.getBoundingClientRect();
    let best = Infinity;
    for (const el of all) {
      if (el === current || el.contains(current)) continue;
      const s = score(from, el.getBoundingClientRect(), dir);
      if (s !== null && s < best) {
        best = s;
        target = el;
      }
    }
  }
  if (!target) return false;
  target.focus({ preventScroll: true });
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ block: dir === 'up' || dir === 'down' ? 'center' : 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  return true;
}

/** Install the global arrow-key handler. Call once at startup. */
export function initSpatialNavigation() {
  window.addEventListener('keydown', (e) => {
    const dir = KEYS[e.key];
    if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const active = document.activeElement as HTMLElement | null;
    if (keepsArrow(active, dir)) return;
    if (active?.closest('[data-spatial="off"]') || document.querySelector('[data-spatial="off"]')) return;
    const interactive = !!active && active !== document.body && active.matches(FOCUSABLE);
    // Off a TV, plain arrow keys on the page still scroll it; we take over only once a control has focus.
    if (!interactive && !isTV()) return;
    if (moveFocus(dir)) e.preventDefault();
  });
}
