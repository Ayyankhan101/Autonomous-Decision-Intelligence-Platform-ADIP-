import { useEffect } from 'react';

const MENU = 'details.header-runtime-details';

/**
 * The header menu is a native <details> element, which stays open until its summary is clicked
 * again, so it used to float over dialogs opened afterwards. Escape or a click outside closes it.
 */
export function useDismissOpenMenus(): void {
  useEffect(() => {
    const close = (keep?: Element | null) => {
      document.querySelectorAll<HTMLDetailsElement>(`${MENU}[open]`).forEach((menu) => {
        if (menu === keep) return;
        // Hiding the menu would drop keyboard focus on <body>; hand it back to the menu's own button.
        const hadFocus = menu.contains(document.activeElement);
        menu.open = false;
        if (hadFocus) menu.querySelector('summary')?.focus();
      });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      close(target?.closest(MENU));
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);
}
