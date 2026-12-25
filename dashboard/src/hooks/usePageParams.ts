import { useMemo, useSyncExternalStore } from 'react';
import { PAGE_PARAMS, paramUrl, type PageParam } from '../lib/views';

type Params = Record<PageParam, string | null>;

const listen = (changed: () => void) => {
  window.addEventListener('popstate', changed);
  return () => window.removeEventListener('popstate', changed);
};
const search = () => window.location.search;

/** Moves to an address of this app. The Back button returns, and every reader of the address follows. */
export function openUrl(url: string) {
  if (url === window.location.pathname + window.location.search + window.location.hash) return;
  window.history.pushState({}, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** The part of the address that says what a page shows inside itself, and a way to change it. */
export function usePageParams(): [Params, (changes: Partial<Params>) => void] {
  const text = useSyncExternalStore(listen, search);
  const params = useMemo(() => {
    const all = new URLSearchParams(text);
    return Object.fromEntries(PAGE_PARAMS.map((name) => [name, all.get(name)])) as Params;
  }, [text]);
  return [params, (changes) => openUrl(paramUrl(window.location.href, changes))];
}
