import { CircleAlert, CircleCheck, CircleMinus, CircleX } from 'lucide-react';
import { CHECK_LABEL } from '../lib/historyText';
import type { CheckResult, PolicyCheck } from '../types/history';
import { Badge, type Tone } from './parts';

const RESULT: Record<CheckResult, [Tone, typeof CircleCheck]> = {
  passed: ['green', CircleCheck],
  review: ['amber', CircleAlert],
  failed: ['red', CircleX],
  not_applicable: ['grey', CircleMinus],
};

export function CheckBadge({ result }: { result: CheckResult }) {
  const [tone, Icon] = RESULT[result];
  return (
    <Badge tone={tone} icon={<Icon size={13} aria-hidden />}>
      {CHECK_LABEL[result]}
    </Badge>
  );
}

/** Every policy check of one decision, in the order in which the guardrail runs them. */
export const PolicyCheckList = ({ checks }: { checks: PolicyCheck[] }) => (
  <ul className="check-list">
    {checks.map((check) => (
      <li key={check.id}>
        <div>
          <b>{check.name}</b>
          <p>{check.detail}</p>
          {check.rule_id && <code>{check.rule_id}</code>}
        </div>
        <CheckBadge result={check.result} />
      </li>
    ))}
  </ul>
);
