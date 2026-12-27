import { useLoad } from '../../hooks/useLoad';
import { fairnessRows } from '../../lib/trust';
import { historyApi } from '../../services/history';
import { Badge, Empty, LoadProblem, More, Panel } from '../parts';
import { PageLink } from './bits';
import './trust.css';

/** Counts per zone and nothing else. Station places and speeds are simulated, so the page gives no verdict. */
export function Fairness({ version }: { version: number }) {
  const { data, error, retry } = useLoad('analytics', (signal) => historyApi.analytics({}, signal), version);
  if (!data) {
    return (
      <Panel title="Fairness between zones">
        {error ? <LoadProblem error={error} retry={retry} /> : <p className="soft" role="status">Loading the counts…</p>}
      </Panel>
    );
  }
  const { rows, need, allEnough } = fairnessRows(data);
  return (
    <Panel title="Fairness between zones" note="Cases, and cases where a unit arrived, in each zone. This page gives no verdict.">
      {error && <LoadProblem error={error} retry={retry} />}
      {rows.length === 0 ? (
        <Empty title="No zone counts yet">The stored records have no cases to count.</Empty>
      ) : (
        <>
          <p className="notice">
            {allEnough ? (
              <b>Every zone has enough cases where a unit arrived to look at. Counts only: no verdict.</b>
            ) : (
              <>
                <b>Not enough data to compare zones.</b> A comparison needs at least {need} cases where a unit arrived in each zone.
              </>
            )}{' '}
            Differences are signals to look into, not proof of unfair treatment. The counts cover every stored run, not only this one. A case whose report could not be read is not counted.
          </p>
          <div className="scroll-x" tabIndex={0} role="region" aria-label="Cases and arrivals by zone">
            <table>
              <thead>
                <tr>
                  <th scope="col">Zone</th>
                  <th scope="col">Cases</th>
                  <th scope="col">Held for a person</th>
                  <th scope="col">Cases where a unit arrived</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.zone}>
                    <th scope="row" className="zone">
                      {row.zone}
                    </th>
                    <td>{row.cases}</td>
                    <td>
                      {row.held} of {row.cases}
                    </td>
                    <td>
                      <span className="cover">
                        <progress value={Math.min(row.responses, need)} max={need} aria-label={`${row.responses} of ${need} cases where a unit arrived in ${row.zone}`} />
                        <span>
                          {row.responses} of {need}
                        </span>
                      </span>
                    </td>
                    <td>{row.enough ? <Badge tone="grey">Enough to look at</Badge> : <Badge tone="grey">Not enough data</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="soft">Station places and unit speeds are simulated, so a difference between zones says nothing about a real service.</p>
      <More title="Why zones can differ">
        <ul className="plain">
          <li>Stations are not necessarily spread evenly, so distance alone can change a travel time.</li>
          <li>A zone may send fewer or less detailed reports.</li>
          <li>More held cases may mean poorer reports, not worse treatment.</li>
        </ul>
      </More>
      <p className="soft">
        The Equity policy, chosen in <PageLink view="settings">Settings</PageLink>, can raise priority by one step for a zone that it treats as underserved.
      </p>
    </Panel>
  );
}
