import { useLoad } from '../../hooks/useLoad';
import { CHECK_LABEL } from '../../lib/historyText';
import { historyApi } from '../../services/history';
import { Empty, LoadProblem, Panel } from '../parts';
import { PageLink } from './bits';
import './trust.css';

/** How each check came out over the newest policy decision of each case in this run, counted by the server. */
export function ChecksTab({ version }: { version: number }) {
  const { data, error, retry } = useLoad('analytics-checks', (signal) => historyApi.analytics({ run: 'current' }, signal), version);
  if (!data) {
    return (
      <Panel title="Policy checks">
        {error ? <LoadProblem error={error} retry={retry} /> : <p className="soft" role="status">Counting the checks…</p>}
      </Panel>
    );
  }
  return (
    <Panel
      title="Policy checks"
      note="The newest policy decision of each case in this run, checked by the same fixed rules in the order of the guardrail. A person's change runs no checks."
    >
      {error && <LoadProblem error={error} retry={retry} />}
      {data.policy_checks.length === 0 ? (
        <Empty title="No policy checks in this run yet">The counts appear when policy has decided a case.</Empty>
      ) : (
        <div className="scroll-x" tabIndex={0} role="region" aria-label="Policy check results">
          <table>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">{CHECK_LABEL.passed}</th>
                <th scope="col">{CHECK_LABEL.review}</th>
                <th scope="col">{CHECK_LABEL.failed}</th>
                <th scope="col">{CHECK_LABEL.not_applicable}</th>
              </tr>
            </thead>
            <tbody>
              {data.policy_checks.map((check) => (
                <tr key={check.id}>
                  <th scope="row">{check.name}</th>
                  <td>{check.passed}</td>
                  <td>{check.review}</td>
                  <td>{check.failed}</td>
                  <td>{check.not_applicable}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="soft">
        To read the checks of one decision, choose it in the <PageLink view="audit" params={{ tab: 'trace' }}>decision trace</PageLink>.
      </p>
    </Panel>
  );
}
