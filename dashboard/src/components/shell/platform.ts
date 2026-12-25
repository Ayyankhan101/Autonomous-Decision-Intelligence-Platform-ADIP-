/** Mac keyboards use Cmd where others use Ctrl. */
export const isMac = (): boolean => /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);

/**
 * After a result or a notification has led to another page, the button that opened the list can be gone (on the
 * Presenter it moves from the sidebar to the header), and the focus then falls to the page. Put it on the content.
 */
export const focusMainIfLost = () =>
  setTimeout(() => {
    if (!document.activeElement || document.activeElement === document.body) document.getElementById('app-main')?.focus();
  }, 0);

/** A field where the person is typing, which can have a shortcut of its own. */
export const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
