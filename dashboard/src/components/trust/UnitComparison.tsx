import { Check } from 'lucide-react';
import { unitComparison } from '../../lib/unitCompare';
import type { DecisionRecord } from '../../types/api';
import { Badge } from '../parts';
import './trust.css';

/**
 * The units that policy looked at for one decision record: status, estimated road time and its source,
 * whether each was chosen, and the reason as stored. A record without a comparison shows no table.
 */
export function UnitComparisonView({ decision, heldIds }: { decision: DecisionRecord; heldIds?: readonly string[] }) {
  const view = unitComparison(decision, heldIds);
  const shortages = view.shortages.map((text) => (
    <p key={text} className="err">
      {text}
    </p>
  ));
  if (view.why) {
    return (
      <>
        <p className="soft">{view.why}</p>
        {shortages}
      </>
    );
  }
  return (
    <div className="unit-compare">
      {view.ranking && <p className="soft">{view.ranking}</p>}
      {view.claim && <p>{view.claim}</p>}
      {view.source && <p className="soft">{view.source}</p>}
      {view.substitution && <p className="soft">{view.substitution}</p>}
      <div className="scroll-x" tabIndex={0} role="region" aria-label="Units compared">
        <table>
          <thead>
            <tr>
              <th scope="col">Unit</th>
              <th scope="col">Status then</th>
              {view.showTime && <th scope="col">Road time</th>}
              <th scope="col">Reason, as stored</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row) => (
              <tr key={row.id} className={row.chosen ? 'picked' : undefined}>
                <th scope="row">
                  {row.label}{' '}
                  {row.chosen ? (
                    <Badge tone="blue" icon={<Check size={13} aria-hidden />}>
                      Chosen
                    </Badge>
                  ) : (
                    <span className="soft">Not chosen</span>
                  )}
                  <small>
                    {row.type}, <span className="zone">{row.zone}</span>
                  </small>
                </th>
                <td>{row.status}</td>
                {view.showTime && <td>{row.time}</td>}
                <td>
                  {row.reason}
                  {row.note && <small>{row.note}</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shortages}
      <p className="soft">{view.limits}</p>
    </div>
  );
}
