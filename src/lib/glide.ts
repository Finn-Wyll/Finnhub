/**
 * Scrolling for D-pad focus. Native smooth scrolling restarts its easing on every press, and
 * nested scrollers can run one after another, so a rail feels like it stutters under a remote.
 * Here each scroller chases its target from wherever it is now: a new press only moves the
 * target, and the motion never stops and restarts. (Anime.js tweens restart from rest, so this
 * is one small frame loop instead; it writes scroll positions, never React state.)
 */

/** Time constant: about 95% of the way there after three of these. */
const TAU_MS = 75;

interface Glide {
  el: Element;
  axis: 'scrollLeft' | 'scrollTop';
  target: number;
  /** Own sub-pixel position: browsers may round the scroll offset they give back. */
  at: number;
}

const active = new Map<string, Glide>();
const ids = new WeakMap<Element, number>();
let nextId = 0;
let raf = 0;
let last = 0;

function keyOf(el: Element, axis: Glide['axis']) {
  if (!ids.has(el)) ids.set(el, nextId++);
  return `${ids.get(el)}:${axis}`;
}

function tick(now: number) {
  const dt = Math.min(50, now - last);
  last = now;
  const k = 1 - Math.exp(-dt / TAU_MS);
  for (const [key, g] of active) {
    g.at += (g.target - g.at) * k;
    const done = Math.abs(g.target - g.at) < 0.5;
    if (done) g.at = g.target;
    g.el[g.axis] = g.at;
    if (done || !g.el.isConnected) active.delete(key);
  }
  raf = active.size ? requestAnimationFrame(tick) : 0;
}

/** Bring `el`'s scroll position to `target` along one axis. `instant` for reduced motion. */
export function glideTo(el: Element, axis: Glide['axis'], target: number, instant = false) {
  const max = axis === 'scrollLeft' ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
  const to = Math.max(0, Math.min(max, target));
  const key = keyOf(el, axis);
  if (instant) {
    active.delete(key);
    el[axis] = to;
    return;
  }
  const running = active.get(key);
  if (running) {
    running.target = to;
    return;
  }
  if (Math.abs(el[axis] - to) < 1) return;
  active.set(key, { el, axis, target: to, at: el[axis] });
  if (!raf) {
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
}

/** Where a scroller is heading (its live position when it is at rest). */
export function glideTarget(el: Element, axis: Glide['axis']) {
  return active.get(keyOf(el, axis))?.target ?? el[axis];
}

/** Stop everything where it is: a page change, or a finger or wheel taking over. */
export function stopGlides() {
  active.clear();
}
