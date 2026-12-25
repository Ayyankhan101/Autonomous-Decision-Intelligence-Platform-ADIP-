import { INCIDENT_TYPE_LABEL } from '../components/ops/opsData';
import type { IncidentDetail, IncidentRecord, IncidentReport, ValidationFinding } from '../types/api';
import { words } from './story';
import { ago } from './time';

/**
 * A report that could not be read has no usable facts. The backend then fills the incident with a
 * fixed type, zone and time (`_rejected_shell` in engine.py), so those must never be shown.
 */
export const isUnreadable = (incident: Pick<IncidentRecord, 'validation_status' | 'source_ids'>) =>
  incident.validation_status === 'hard_rejected' && incident.source_ids.length === 0;

export const reportedAt = (incident: IncidentRecord, clock?: string | null) =>
  isUnreadable(incident) ? 'time not known' : `reported ${ago(incident.first_seen_simulated, clock)}`;

/** The details are loaded on their own, so they can belong to another case or miss the newest report. */
export const reportsLoaded = (incident: IncidentRecord, detail?: IncidentDetail | null): detail is IncidentDetail =>
  detail?.incident.incident_id === incident.incident_id &&
  (isUnreadable(incident) || detail.reports.length === incident.report_count);

/** The warnings of `jevcity/ingestion/validate.py`. */
const WARNING: Record<string, string> = {
  missing_injury_count: 'It says “severe” but reports no injuries, or does not say.',
  free_text_notes_present: 'It has a written note. The models and Laya do not read it. The note only lowers the data quality a little.',
  injected_data: 'The simulation marked it as injected test data.',
};
export const warningText = (finding: ValidationFinding) => WARNING[finding.code] ?? finding.message;

export interface ReportLine {
  label: string;
  value: string;
  /** `conflict`: the backend compares this fact and the reports disagree. `differs`: they differ, but nothing compares it. */
  mark: 'conflict' | 'differs' | null;
}

const count = (value?: number | null) => (value == null ? null : String(value));
/** The first four are the facts that `jevcity/ingestion/correlate.py` compares. */
const FACTS: [label: string, compared: boolean, read: (report: IncidentReport) => string | null][] = [
  ['Severity', true, ({ reported_attributes: { severity } }) => (severity ? words(severity) : null)],
  ['Zone', true, ({ location }) => location.zone],
  ['Road', true, ({ location }) => location.road_segment_id],
  ['Injuries', true, ({ reported_attributes }) => count(reported_attributes.injuries_reported)],
  ['Type', false, ({ incident_type }) => INCIDENT_TYPE_LABEL[incident_type]],
  ['Vehicles involved', false, ({ reported_attributes }) => count(reported_attributes.vehicles_involved)],
  ['Lanes blocked', false, ({ reported_attributes }) => count(reported_attributes.lanes_blocked)],
];

/** The facts of each report, with a mark where the reports differ. A missing value is not a conflict. */
export function reportLines(reports: readonly IncidentReport[]): ReportLine[][] {
  const differing = FACTS.map(([, , read]) => new Set(reports.map(read).filter((value) => value !== null)).size > 1);
  return reports.map((report) =>
    FACTS.map(([label, compared, read], index) => {
      const value = read(report);
      const mark = compared ? 'conflict' : 'differs';
      return { label, value: value ?? 'Not given', mark: differing[index] && value !== null ? mark : null };
    }),
  );
}
