/**
 * Safari on a Mac (not iPhone/iPad, and not Chrome/Edge/Firefox, which also mention
 * "Safari" in their user agent). Only Mac Safari has the per-site Auto-Play setting
 * that lets an embedded player start with sound.
 */
export function isMacSafari(): boolean {
  try {
    const ua = navigator.userAgent;
    const mac = /Macintosh/.test(ua) && navigator.maxTouchPoints <= 1; // iPadOS also says Macintosh, but has touch
    return mac && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/.test(ua);
  } catch {
    return false;
  }
}
