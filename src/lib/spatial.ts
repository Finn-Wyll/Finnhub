import { isTV } from './input';
import { glideTo, stopGlides } from './glide';
import { prefersReducedMotion } from './motion';

/**
 * Spatial navigation for D-pad remotes (and arrow-key users): an arrow key moves
 * focus to the nearest focusable element in that direction. It only acts when an
 * interactive element already has focus (on a TV also from nothing, to get
 * started), never inside text fields, sliders or selects, and not where a region
 * opts out with data-spatial="off" (the desktop player, whose arrows skip).
 *
 * Markup the engine understands:
 * - data-row            a row that remembers its last focused item; coming back from above or
 *                       below returns there.
 * - data-row="current"  entering lands on the selected item (nav tabs, genre chips).
 * - data-row="start"    entering lands on the item marked data-row-home, or the first (a Play button).
 * - data-row-loading    a row whose items are not in yet: Down waits at it instead of jumping past.
 * - data-scroll-top     focus inside brings the page to its very top (hero sections).
 * - data-spatial-scope  while present, arrows stay inside it (menus, the episode list).
 * - data-nav-left/-right  a selector to try first in that direction, for items off the row's line.
 */

const FOCUSABLE = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([type="hidden"]):not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

type Dir = 'up' | 'down' | 'left' | 'right';
const KEYS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** Holding an arrow repeats faster than anyone can follow; this is a steady, readable pace. */
const REPEAT_MS = 110;

function visible(el: HTMLElement) {
  if (el.closest('[inert], [aria-hidden="true"], [hidden]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  // Parked above the document, like the skip link until it is focused.
  if (r.bottom + window.scrollY <= 0) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.pointerEvents !== 'none' && parseFloat(cs.opacity) > 0.05;
}

/** Where focus may go: an open modal dialog or menu traps it, otherwise the whole page. */
function scope(): ParentNode {
  const modal = document.querySelector<HTMLElement>('dialog[open], [aria-modal="true"]');
  return modal ?? document.querySelector<HTMLElement>('[data-spatial-scope]:not([hidden])') ?? document;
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
    if (el.readOnly || ['button', 'submit', 'checkbox', 'radio', 'reset'].includes(el.type)) return false;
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

/** The best visible candidate. Style lookups are slow on TVs, so only the front-runners get one. */
function nearest(root: ParentNode, current: HTMLElement, dir: Dir): HTMLElement | undefined {
  const from = current.getBoundingClientRect();
  const ranked: { el: HTMLElement; s: number }[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el === current || el.contains(current)) continue;
    const s = score(from, el.getBoundingClientRect(), dir);
    if (s !== null) ranked.push({ el, s });
  }
  // The top bar is fixed, so on a scrolled page it can be the closest thing above: only go there
  // once there is no more content that way.
  const bar = (el: Element) => (dir === 'up' && el.closest('header') && !current.closest('header') ? 1 : 0);
  ranked.sort((a, b) => bar(a.el) - bar(b.el) || a.s - b.s);
  return ranked.find(({ el }) => visible(el))?.el;
}

/** Last focused item per row, for as long as the row is on the page. */
const rowMemory = new WeakMap<Element, HTMLElement>();
const rowOf = (el: Element) => el.closest<HTMLElement>('[data-row]');

/** Entering another row: go where that row wants focus rather than to whatever is closest. */
function enterRow(target: HTMLElement, current: HTMLElement): HTMLElement {
  const row = rowOf(target);
  if (!row || row === rowOf(current)) return target;
  let pick: HTMLElement | null | undefined;
  const items = [...row.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (row.dataset.row === 'current') pick = items.find((el) => el.matches('[aria-current="page"], [aria-pressed="true"], [aria-selected="true"]')) ?? items[0];
  else if (row.dataset.row === 'start') pick = items.find((el) => el.hasAttribute('data-row-home')) ?? items[0];
  else pick = rowMemory.get(row);
  return pick && pick.isConnected && row.contains(pick) && visible(pick) ? pick : target;
}

/** The nearest ancestor that scrolls vertically; null inside fixed chrome, where nothing should scroll. */
function scrollerY(el: HTMLElement): Element | null {
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (!n.classList.contains('rail') && /auto|scroll/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) return n;
    if (cs.position === 'fixed' || n instanceof HTMLDialogElement) return null;
  }
  return document.scrollingElement;
}

/** Bring a focused element into comfortable view: its row to the middle of the screen, itself to the middle of its rail. */
export function reveal(el: HTMLElement, instant = prefersReducedMotion()) {
  const page = document.scrollingElement;
  const r = el.getBoundingClientRect();
  const rail = el.closest<HTMLElement>('.rail');
  if (rail && rail.scrollWidth > rail.clientWidth + 1) {
    const b = rail.getBoundingClientRect();
    glideTo(rail, 'scrollLeft', rail.scrollLeft + r.left + r.width / 2 - (b.left + b.width / 2), instant);
  }
  if (el.closest('header, [data-scroll-top]')) {
    if (page) glideTo(page, 'scrollTop', 0, instant);
    return;
  }
  const s = scrollerY(el);
  if (!s) return;
  const view = s === page ? { top: 0, height: window.innerHeight } : s.getBoundingClientRect();
  glideTo(s, 'scrollTop', s.scrollTop + r.top + r.height / 2 - (view.top + view.height / 2), instant);
}

/** Focus the best starting point on the page. Returns false when nothing is ready yet. */
export function focusStart(): boolean {
  const root = scope();
  const preferred = root.querySelector<HTMLElement>('[data-autofocus]');
  let target = preferred && visible(preferred) ? preferred : undefined;
  if (!target) {
    // Otherwise the first control in view, preferring page content over the nav.
    const inView = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight && visible(el);
    });
    target = inView.find((el) => el.closest('main')) ?? inView[0];
  }
  if (!target) return false;
  target.focus({ preventScroll: true });
  if (isTV()) reveal(target);
  return true;
}

export function moveFocus(dir: Dir): boolean {
  const current = document.activeElement as HTMLElement | null;
  const root = scope();
  if (!current || current === document.body || !root.contains(current) || !current.matches(FOCUSABLE) || !visible(current)) return focusStart();

  const vertical = dir === 'up' || dir === 'down';
  const hint = dir === 'left' ? current.dataset.navLeft : dir === 'right' ? current.dataset.navRight : undefined;
  const hinted = hint ? root.querySelector<HTMLElement>(hint) : null;
  let target = hinted && visible(hinted) ? hinted : nearest(root, current, dir);
  if (dir === 'down') {
    // A row still loading sits between here and the target: scroll to it (which loads it) and wait.
    const below = current.getBoundingClientRect().bottom - 4;
    const limit = target ? target.getBoundingClientRect().top : Infinity;
    const waiting = [...root.querySelectorAll<HTMLElement>('[data-row-loading]')].find((el) => {
      const top = el.getBoundingClientRect().top;
      return top >= below && top < limit;
    });
    if (waiting) {
      reveal(waiting);
      return true;
    }
  }
  if (!target) return false;
  if (vertical) target = enterRow(target, current);
  target.focus({ preventScroll: true });
  if (isTV()) reveal(target);
  else target.scrollIntoView({ block: vertical ? 'center' : 'nearest', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  return true;
}

/** Install the global arrow-key handler. Call once at startup. */
export function initSpatialNavigation() {
  const tv = isTV();
  let lastMove = 0;
  document.addEventListener('focusin', (e) => {
    const row = e.target instanceof Element ? rowOf(e.target) : null;
    if (row) rowMemory.set(row, e.target as HTMLElement);
  });
  window.addEventListener('wheel', stopGlides, { passive: true });
  window.addEventListener('pointerdown', stopGlides, { passive: true });

  window.addEventListener('keydown', (e) => {
    const dir = KEYS[e.key];
    if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const active = document.activeElement as HTMLElement | null;
    if (keepsArrow(active, dir)) return;
    if (active?.closest('[data-spatial="off"]') || document.querySelector('[data-spatial="off"]')) return;
    const interactive = !!active && active !== document.body && active.matches(FOCUSABLE);
    // Off a TV, plain arrow keys on the page still scroll it; we take over only once a control has focus.
    if (!interactive && !tv) return;
    if (tv) {
      // The page never scrolls by itself under a remote; only focus moves it.
      e.preventDefault();
      if (e.repeat && e.timeStamp - lastMove < REPEAT_MS) return;
      lastMove = e.timeStamp;
      const page = document.scrollingElement;
      // Nothing further that way: let the rest of the page be read.
      if (!moveFocus(dir) && scope() === document && page && (dir === 'up' || dir === 'down')) {
        glideTo(page, 'scrollTop', dir === 'up' ? 0 : page.scrollHeight, prefersReducedMotion());
      }
      return;
    }
    if (moveFocus(dir)) e.preventDefault();
  });
}
