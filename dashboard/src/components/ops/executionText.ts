import type { ExecutionUnit } from '../../types/api';
import { RESOURCE_TYPE_LABEL } from './opsData';

export function describeUnit(unit: ExecutionUnit) {
  const name =
    RESOURCE_TYPE_LABEL[unit.category] + ' ' + unit.resource_id.toUpperCase();
  switch (unit.phase) {
    case 'assigned':
      return name + ' is assigned and awaiting dispatch.';
    case 'dispatched':
      return name + ' has been dispatched.';
    case 'travelling':
      return name + ' is travelling to the response point.';
    case 'arrived':
      return name + ' has arrived at the response point.';
    case 'responding':
      return name + ' has arrived. Simulated response is in progress.';
    case 'returning':
      return (
        'Resolved under simulation rules. ' + name + ' is returning to station.'
      );
    case 'released':
      return name + ' returned to station and was released.';
    case 'route_unavailable':
      return (
        name +
        ' is reserved. No connected road route was found. Dispatch is blocked.'
      );
    case 'cancelled':
      return (
        'Travel stopped for ' +
        name +
        '. Check the current assignment and decision.'
      );
    default:
      return name + ' · ' + unit.phase;
  }
}
