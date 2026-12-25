import type { CheckResult, HistoryRow, PolicyResult } from '../types/history';
import type { OverrideType } from '../types/api';

export const POLICY_RESULT_LABEL: Record<PolicyResult, string> = {
  allowed: 'Allowed',
  held: 'Held for a person',
  escalated: 'No unit was free',
  rejected: 'Report not used',
};

export const CHECK_LABEL: Record<CheckResult, string> = {
  passed: 'Passed',
  review: 'Needs review',
  failed: 'Failed',
  not_applicable: 'Not applicable',
};

/** What a person did, in the past tense. */
export const OVERRIDE_LABEL: Record<OverrideType, string> = {
  CHANGE_PRIORITY: 'Changed the priority',
  ASSIGN_RESOURCES: 'Approved a response',
  DISMISS_INCIDENT: 'Rejected and closed',
  ESCALATE_TO_HUMAN: 'Asked for another check',
  MARK_DATA_UNTRUSTED: 'Marked the data as untrusted',
  OVERRIDE_AUTOMATION_HOLD: 'Lifted the hold',
};

/** How the case of a record ended, or that it did not. */
export function caseEnd({ case_state, closed_how }: Pick<HistoryRow, 'case_state' | 'closed_how'>): string {
  if (case_state === 'open') return 'Open';
  if (case_state === 'unfinished') return 'Not finished. The run ended first';
  if (closed_how === 'responded') return 'Closed after the response';
  if (closed_how === 'dismissed') return 'Rejected by a person';
  if (closed_how === 'closed_by_person') return 'Closed by a person';
  return 'Closed';
}
