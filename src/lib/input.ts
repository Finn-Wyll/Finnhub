import { focusStart } from './spatial';

/**
 * Input modality: is this a TV (driven by a D-pad remote), and is the person
 * currently using a pointer or keys? Both are mirrored onto <html> as
 * data-tv / data-input so CSS can adapt (bigger focus treatment on TVs).
 */

const TV_UA = /\b(Android ?TV|GoogleTV|BRAVIA|AFT[A-Z]|SMART-?TV|SmartTV|Tizen|Web0S|webOS|HbbTV|NetCast|CrKey|Roku|Viera|PhilipsTV|Hisense|AndroidTV)\b/i;

let tv: boolean | null = null;

/** A TV browser, by user agent, or an Android device with no pointer at all. */
export function isTV(): boolean {
  if (tv !== null) return tv;
  try {
    const ua = navigator.userAgent;
    const noPointer = window.matchMedia('(pointer: none)').matches;
    tv = TV_UA.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua) && noPointer);
  } catch {
    tv = false;
  }
  return tv;
}

const APP_KEY = 'finnhub:app';
let app: string | null | undefined;

/** Running inside the Samsung TV (Tizen) wrapper app in tizen/, which opens the site with ?app=tizen. */
export function isTizenApp(): boolean {
  if (app === undefined) {
    try {
      const url = new URL(location.href);
      if (url.searchParams.get('app') === 'tizen') {
        sessionStorage.setItem(APP_KEY, 'tizen');
        url.searchParams.delete('app');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      }
      app = sessionStorage.getItem(APP_KEY);
    } catch {
      app = null;
    }
  }
  return app === 'tizen';
}

/**
 * The Samsung remote's Back key (keyCode 10009). A browser handles it itself, but inside the
 * wrapper app nothing does, so: close what is open (a dialog, menu or the episode list), else go
 * back a page. On the first page it returns to the top, and never leaves the app by accident
 * (Home or Exit on the remote does).
 */
function onTizenBack(e: KeyboardEvent) {
  if (e.keyCode !== 10009 && e.key !== 'XF86Back') return;
  e.preventDefault();
  const dialog = document.querySelector('dialog[open]');
  if (dialog) {
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    return;
  }
  const a = document.activeElement;
  const open = document.querySelector('[role="dialog"]:not([hidden]), aside[aria-label="Episodes"]:not([hidden])');
  if (open || (a instanceof HTMLInputElement && a.value)) {
    (a ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return;
  }
  if ((history.state?.idx ?? 0) > 0) history.back();
  else focusStart();
}

export type Modality = 'pointer' | 'keys';
let modality: Modality = 'pointer';
export const currentModality = () => modality;

/** Start tracking modality and mark <html>. Call once at startup. */
export function initInput() {
  const root = document.documentElement;
  if (isTV()) {
    root.dataset.tv = '';
    modality = 'keys';
  }
  root.dataset.input = modality;
  if (isTizenApp()) {
    root.dataset.app = 'tizen';
    window.addEventListener('keydown', onTizenBack);
  }
  const set = (m: Modality) => {
    if (m === modality) return;
    modality = m;
    root.dataset.input = m;
  };
  window.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && e.movementX + e.movementY !== 0 && set('pointer'), { passive: true });
  window.addEventListener('pointerdown', () => set('pointer'), { passive: true });
  window.addEventListener('keydown', (e) => {
    if (/^(Arrow|Tab|Enter|Media)/.test(e.key) || e.key === ' ') set('keys');
  });
}
