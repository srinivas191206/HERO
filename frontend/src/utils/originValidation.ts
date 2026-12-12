/**
 * Same-origin check for iframe postMessage events.
 * Deliberately plain string equality: the experimental Origin API
 * (Origin.from(event/window)) is not reliable across browsers and
 * silently rejected every viewer message, leaving the embedded 3D
 * view stuck on "Initializing..." while standalone worked.
 */
export function isTrustedSameOriginEvent(event: MessageEvent): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(event.origin) && event.origin !== 'null' && event.origin === window.location.origin;
}
