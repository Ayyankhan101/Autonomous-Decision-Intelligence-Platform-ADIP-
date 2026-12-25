import type { MouseEvent, ReactNode } from 'react';
import { CircleAlert, CircleCheck, CircleHelp, CircleX, Info } from 'lucide-react';
import { openUrl } from '../../hooks/usePageParams';
import type { Status } from '../../lib/trust';
import { paramUrl, tabUrl, type DashboardTab, type PageParam } from '../../lib/views';
import { Badge } from '../parts';

const ICON = { green: CircleCheck, amber: CircleAlert, red: CircleX, blue: Info, grey: CircleHelp } as const;

/** A status word with an icon, so that colour never carries the meaning alone. */
export function StateBadge({ status }: { status: Status }) {
  const Icon = ICON[status.tone];
  return (
    <Badge tone={status.tone} icon={<Icon size={13} aria-hidden />}>
      {status.word}
    </Badge>
  );
}

/** The address of a page of this app, with the parameters that say what it shows inside itself. */
function pageUrl(view: DashboardTab, params: Partial<Record<PageParam, string | null>> = {}): string {
  const page = new URL(tabUrl(window.location.href, view), window.location.href);
  return paramUrl(page.href, params);
}

/** A link to another page or section. A plain click moves without a reload, and the Back button returns. */
export function PageLink({ view, params, className = 'link', children }: { view: DashboardTab; params?: Partial<Record<PageParam, string | null>>; className?: string; children: ReactNode }) {
  const href = pageUrl(view, params);
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openUrl(href);
  };
  return (
    <a href={href} className={className} onClick={follow}>
      {children}
    </a>
  );
}
