import { useEffect } from 'react';

const MENUS = 'details.operations-tools';
const POPOVER = 'details.feed-tools';

/**
 * The Command Center menus are native <details> elements, which stay open until their summary is
 * clicked again, so they used to float over dialogs opened afterwards. Escape closes any open menu;
 * a click outside closes only the "More" popover. The Simulation Director is deliberately left open
 * on outside clicks because "Place incident" needs a click on the map while it is open.
 */
export function useDismissOpenMenus(): void {
  useEffect(() => {
    const close = (selector: string, keep?: Element | null) => {
      document.querySelectorAll<HTMLDetailsElement>(`${selector}[open]`).forEach((menu) => {
        if (menu === keep) return;
        // Hiding the menu would drop keyboard focus on <body>; hand it back to the menu's own button.
        const hadFocus = menu.contains(document.activeElement);
        menu.open = false;
        if (hadFocus) menu.querySelector('summary')?.focus();
      });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close(MENUS);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      close(POPOVER, target?.closest(POPOVER));
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);
}
