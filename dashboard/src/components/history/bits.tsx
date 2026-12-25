import type { MouseEvent, ReactNode } from 'react';
import { CircleAlert, CircleCheck, CirclePause, CircleX, User } from 'lucide-react';
import { openUrl } from '../../hooks/usePageParams';
import { POLICY_TONE, finalDecision } from '../../lib/history';
import { POLICY_RESULT_LABEL } from '../../lib/historyText';
import type { HistoryRow, PolicyResult } from '../../types/history';
import { Badge } from '../parts';

/** A link to another address of this app. A plain click moves without a reload, and the Back button returns. */
export function Go({ href, className, uid, children }: { href: string; className?: string; uid?: string; children: ReactNode }) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openUrl(href);
  };
  return (
    <a href={href} className={className} data-uid={uid} onClick={follow}>
      {children}
    </a>
  );
}

const ICON: Record<PolicyResult, typeof CircleCheck> = {
  allowed: CircleCheck,
  held: CirclePause,
  escalated: CircleAlert,
  rejected: CircleX,
};

/** What policy itself decided. Colour comes with the words and an icon. */
export function PolicyBadge({ result }: { result: PolicyResult }) {
  const Icon = ICON[result];
  return (
    <Badge tone={POLICY_TONE[result]} icon={<Icon size={13} aria-hidden />}>
      {POLICY_RESULT_LABEL[result]}
    </Badge>
  );
}

/** What the record ended as: the signed person's action, or else the policy result. */
export function FinalBadge({ row }: { row: Pick<HistoryRow, 'policy_result' | 'override_type' | 'latest'> }) {
  const { text, tone } = finalDecision(row);
  const Icon = row.override_type ? User : ICON[row.policy_result];
  return (
    <Badge tone={tone} icon={<Icon size={13} aria-hidden />}>
      {text}
    </Badge>
  );
}
