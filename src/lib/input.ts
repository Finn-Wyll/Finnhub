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
