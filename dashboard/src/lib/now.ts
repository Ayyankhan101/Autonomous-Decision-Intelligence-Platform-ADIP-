import type { AuditEntry, StatePayload } from '../types/api';
import type { Case } from './cases';
import { holdCauses, holdRules, typeName, unitName, whyStopped } from './explain';

export interface Now {
  title: string;
  text: string;
  tone: 'red' | 'amber' | 'blue' | 'grey';
}

const ABOUT_THE_REPORT: ReadonlySet<string> = new Set(['R-DATA-QUALITY-HOLD-01', 'R-LOCATION-OUTSIDE-SERVICE-AREA-01']);

/** Why nothing is dispatched automatically. The agreed sentence is about the report, so other causes have their own. */
function holdText({ ruling }: Case): string {
  const action = ruling?.override?.override_type;
  if (action === 'ESCALATE_TO_HUMAN') return 'A person asked for another check, and a person must still decide.';
  if (action === 'MARK_DATA_UNTRUSTED') return 'A person marked the report data as untrusted, so it requires verification.';
  const rules = ruling ? holdRules(ruling) : [];
  if (!ruling || !rules.length || rules.some((rule) => ABOUT_THE_REPORT.has(rule)))
    return 'Automatic dispatch is on hold because this report requires verification.';
  return `Automatic dispatch is on hold because ${holdCauses(ruling)}.`;
}

/**
 * What is happening with a case at this moment, and what it is waiting for.
 * `closing` is the audit record of the person who closed it, if there is one.
 */
export function whatNow(
  item: Case,
  state: Pick<StatePayload, 'feed_mode' | 'running' | 'execution'> | null,
  closing?: AuditEntry,
): Now {
  const { status, units, movement, decision } = item;
  const names = units.map((unit) => unitName(unit.resource_id, unit.type)).join(', ');
  const are = units.length > 1 ? 'are' : 'is';
  // Policy sends one unit: the first free one of the suitable types.
  const busy = (decision?.unit_review?.unavailable_types ?? []).map(typeName);
  const shortage = busy.length ? `No ${busy.join(' or ')} was free. ${busy.length > 1 ? 'One of them is enough. ' : ''}` : '';
  // Simulated units only move while the simulation clock runs.
  const paused = state && !state.running && movement.length > 0 ? 'The clock is paused, so nothing moves until it runs again. ' : '';
  const reserved = names && `${names} ${are} still reserved, but not moving.`;

  switch (status) {
    case 'assessing':
      return { title: 'The report is being assessed', text: 'There is no decision yet.', tone: 'blue' };
    case 'held':
      return {
        title: 'A person needs to decide',
        text: `${holdText(item)} ${reserved || 'No unit has been sent.'}`,
        tone: 'amber',
      };
    case 'shortage':
      return {
        title: units.length ? 'The response is not complete' : 'No suitable unit was free',
        text: shortage + (reserved || 'Nothing was sent. Try again when a unit is free, or close the case.'),
        tone: 'red',
      };
    case 'rejected':
      return {
        title: 'The report was rejected',
        text: `${reserved ? `A report of this case failed the input checks. ${reserved}` : 'It failed the input checks, so nothing was sent.'} Report the incident again if it is real, or close this one.`,
        tone: 'amber',
      };
    case 'no_unit':
      return {
        title: 'No unit is assigned',
        text: 'This incident is open, but no unit is reserved for it. Send one, or close the case.',
        tone: 'amber',
      };
    case 'no_dispatch':
      return {
        title: 'Policy sends no unit',
        text: 'At Low priority, policy records the incident and sends nobody. You can still send a unit.',
        tone: 'blue',
      };
    case 'stuck': {
      const stopped = movement.filter((unit) => unit.phase === 'route_unavailable' || unit.phase === 'cancelled');
      return {
        title: `${stopped.map((unit) => unitName(unit.resource_id, unit.category)).join(', ')} ${stopped.length > 1 ? 'are' : 'is'} assigned but cannot move`,
        text: `${whyStopped(movement)} The case will not close by itself, so close it when the response is done.`,
        tone: 'amber',
      };
    }
    case 'assigned': {
      let text = state?.feed_mode === 'live'
        ? 'No vehicle tracking is connected, so movement is not shown.'
        : 'Simulated travel is off, so movement is not shown. You can turn it on in Settings.';
      if (movement.length) text = paused || 'Simulated dispatch follows in a moment.';
      // The backend plans no trip after some signed decisions, so this must not promise one.
      else if (state?.execution?.enabled) text = 'No simulated trip has started. If none starts, close the case when the response is done.';
      return { title: `${names} ${are} assigned`, text, tone: 'blue' };
    }
    case 'travelling': {
      const there = movement.filter((unit) => unit.phase === 'arrived' || unit.phase === 'responding');
      const coming = units.filter((unit) => !there.some((other) => other.resource_id === unit.resource_id));
      return {
        title: `${coming.map((unit) => unitName(unit.resource_id, unit.type)).join(', ')} ${coming.length > 1 ? 'are' : 'is'} on the way`,
        text:
          (there.length ? `Already on scene: ${there.map((unit) => unitName(unit.resource_id, unit.category)).join(', ')}. ` : '') +
          paused +
          'Simulated movement, not GPS.',
        tone: 'blue',
      };
    }
    case 'on_scene':
      return { title: `${names} ${are} on scene`, text: `${paused || 'The simulated response is in progress. '}The case closes when the response ends.`, tone: 'blue' };
    case 'closed': {
      const override = decision?.override;
      // A simulated response also closes a case when it ends. The audit record of that has the actor "system".
      const ended = state?.execution?.events.some(
        (event) =>
          event.incident_id === item.incident.incident_id &&
          event.phase === 'resolved' &&
          // A replay can use the id of an older incident again, but never the id of its decisions.
          item.history.some((record) => record.decision_id === event.decision_id),
      );
      let text = 'The record of who closed it is in the audit log.';
      if (closing && closing.actor !== 'system') text = `${closing.actor}: ${closing.reason}`;
      else if (override?.override_type === 'DISMISS_INCIDENT') text = `${override.operator_id}: ${override.reason}`;
      else if (ended || closing) text = 'The simulated response ended, so the case closed by itself.';
      const back = movement.filter((unit) => unit.phase === 'returning').map((unit) => unitName(unit.resource_id, unit.category));
      if (back.length) text += ` ${back.join(', ')} ${back.length > 1 ? 'are' : 'is'} returning and ${back.length > 1 ? 'are' : 'is'} not free yet.`;
      return { title: 'Closed', text, tone: 'grey' };
    }
  }
}
