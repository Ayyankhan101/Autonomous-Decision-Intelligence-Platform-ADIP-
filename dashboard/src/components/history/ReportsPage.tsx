import { EMPTY_TEXT, emptyKind, narrowed, type ListFilters } from '../../lib/history';
import {
  POLICY_KEYS,
  PRIORITY_KEYS,
  TYPE_KEYS,
  countRows,
  dayRows,
  nLine,
  originText,
  partRows,
  periodText,
  sumOf,
  unitRows,
  zoneRows,
} from '../../lib/historyCharts';
import type { AnalyticsResponse } from '../../types/history';
import { Empty } from '../parts';
import { Bars } from './Bars';

const SIMULATED = 'Times are set by the simulation, so they say nothing about a real service.';

/** The Reports tab: counts first, then the charts. Every number comes from the analytics answer. */
export function ReportsPage({ data, filters }: { data: AnalyticsResponse; filters: ListFilters }) {
  const { cases } = data;
  const origin = originText(data.by_origin);
  const days = dayRows(data.per_day);
  const units = unitRows(data.units_now);
  const empty = EMPTY_TEXT[emptyKind(filters)];
  const narrow = narrowed(filters);
  const undecided = sumOf(data.by_priority) < cases;
  const unitsChart = (
    <Bars
      title="Units in use now"
      unit="Units in use, also those that drive back to their station"
      nText={nLine(units.reduce((total, row) => total + (row.n ?? 0), 0), 'units')}
      rows={units}
      note="Availability is simulated. The filters do not change this chart."
    />
  );

  return (
    <>
      <div className="hx-tiles">
        <div>
          <span>Decisions</span>
          <strong>{data.decisions}</strong>
          <small>in {cases} {cases === 1 ? 'case' : 'cases'}</small>
        </div>
        <div>
          <span>Held for a person</span>
          <strong>{data.cases_held}</strong>
          <small>of {cases} {cases === 1 ? 'case' : 'cases'}</small>
        </div>
        <div>
          <span>Signed by a person</span>
          <strong>{data.cases_changed_by_person}</strong>
          <small>of {cases} {cases === 1 ? 'case' : 'cases'}</small>
        </div>
        <div>
          <span>Runs</span>
          <strong>{data.runs}</strong>
          <small>A reset starts a new run.</small>
        </div>
        <div>
          <span>Stored between</span>
          <strong className="date">{periodText(data.first_recorded_at, data.last_recorded_at)}</strong>
          <small>Real dates, UTC</small>
        </div>
      </div>
      {narrow && <p className="soft">Counts only the records that match the filters.</p>}
      {origin && <p className="soft">Source of the cases: {origin}.</p>}

      {data.decisions === 0 ? (
        <>
          <Empty title={empty.title}>{empty.body}</Empty>
          <div className="hx-charts">{unitsChart}</div>
        </>
      ) : (
        <div className="hx-charts">
          <Bars
            title="Average time for each part"
            unit="Simulated time, average of the cases that have a simulated trip"
            nText="n is under each name."
            rows={partRows(data.parts)}
            note={`${SIMULATED} Report to decision ends at the decision that sent the unit, so a wait for a person counts. Travel is the shortest trip of the units sent to a case. Report to close is the whole case, not another part.`}
          />
          <Bars
            title="Travel by zone"
            unit="Average of the shortest simulated trip of each case"
            nText="n is under each name."
            rows={zoneRows(data.travel_by_zone)}
            note={`${SIMULATED} Station places and speeds are simulated too.`}
          />
          <Bars
            title="Policy results"
            unit="What policy itself decided, not counting signatures"
            nText={nLine(sumOf(data.policy_results), 'policy decisions')}
            rows={countRows(data.policy_results, POLICY_KEYS)}
            note="The colour follows the policy result, and each result has its words."
          />
          <Bars
            title="By type"
            unit="Type of each case that could be read"
            nText={nLine(sumOf(data.by_type), 'cases')}
            rows={countRows(data.by_type, TYPE_KEYS)}
          />
          <Bars
            title="By priority"
            unit={`Priority of the newest ${narrow ? 'matching ' : ''}record of each case, from the highest`}
            nText={nLine(sumOf(data.by_priority), 'cases')}
            rows={countRows(data.by_priority, PRIORITY_KEYS)}
            note={undecided ? 'Cases without a decided priority are not counted here. That includes refused reports and holds after a model failure.' : undefined}
          />
          <Bars
            title="Per day"
            unit="Records stored on each real UTC date"
            nText={nLine(sumOf(data.per_day), 'decisions')}
            rows={days}
            note={days.length < 7 ? `Only ${days.length} ${days.length === 1 ? 'day' : 'days'} of records. That is too short to show a trend.` : undefined}
          />
          {unitsChart}
        </div>
      )}
    </>
  );
}
