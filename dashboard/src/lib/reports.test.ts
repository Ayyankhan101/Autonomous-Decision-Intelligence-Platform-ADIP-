import { describe, expect, it } from 'vitest';
import type { IncidentDetail, IncidentRecord, IncidentReport, ValidationResult } from '../types/api';
import { isUnreadable, reportLines, reportedAt, reportsLoaded, warningText } from './reports';

const incident = (more: Partial<IncidentRecord> = {}) =>
  ({
    incident_id: 'a',
    validation_status: 'valid',
    source_ids: ['caller-1'],
    report_count: 1,
    first_seen_simulated: '2026-09-27T10:00:00Z',
    ...more,
  }) as IncidentRecord;
const unreadable = incident({ validation_status: 'hard_rejected', source_ids: [] });

const report = (attributes: object = {}, more: object = {}) =>
  ({
    event_id: 'e',
    source_id: 'caller-1',
    incident_type: 'fire',
    simulated_time: '2026-09-27T10:00:00Z',
    location: { zone: 'north', lat: 34, lon: 71, road_segment_id: 'road-1' },
    reported_attributes: { severity: 'severe', injuries_reported: 2, ...attributes },
    ...more,
  }) as unknown as IncidentReport;
const marks = (...reports: IncidentReport[]) =>
  reportLines(reports).map((lines) => Object.fromEntries(lines.map((line) => [line.label, line.mark])));

describe('comparing reports', () => {
  it('marks a conflict only in the four facts that the backend compares', () => {
    const [first, second] = marks(report({ vehicles_involved: 1 }), report({ injuries_reported: 0, vehicles_involved: 3 }));
    expect(first).toMatchObject({ Injuries: 'conflict', Severity: null, Zone: null, 'Vehicles involved': 'differs' });
    expect(second).toEqual(first);
  });

  it('does not call a missing value a conflict', () => {
    const [first, second] = marks(report(), report({ injuries_reported: null, severity: undefined }));
    expect(first).toMatchObject({ Injuries: null, Severity: null });
    expect(second).toEqual(first);
  });

  it('marks only the reports that gave a value', () => {
    const all = marks(report(), report({ injuries_reported: 5 }), report({ injuries_reported: null }));
    expect(all.map((lines) => lines.Injuries)).toEqual(['conflict', 'conflict', null]);
  });

  it('shows zero as zero and a missing value as not given', () => {
    const [lines] = reportLines([report({ injuries_reported: 0 })]);
    const value = (label: string) => lines.find((line) => line.label === label)?.value;
    expect(value('Injuries')).toBe('0');
    expect(value('Vehicles involved')).toBe('Not given');
  });
});

describe('a report that could not be read', () => {
  it('is known by its missing sources, and its invented time is never shown', () => {
    expect(isUnreadable(unreadable)).toBe(true);
    expect(isUnreadable(incident({ validation_status: 'hard_rejected' }))).toBe(false);
    expect(reportedAt(unreadable)).toBe('time not known');
    expect(reportedAt(incident())).toBe('reported at 10:00:00 UTC');
  });
});

describe('loaded reports', () => {
  const detail = (id: string, reports: IncidentReport[]) =>
    ({ incident: { incident_id: id }, reports, validations: [] as ValidationResult[] }) as unknown as IncidentDetail;

  it('count only when they belong to this case and none is missing', () => {
    expect(reportsLoaded(incident(), null)).toBe(false);
    expect(reportsLoaded(incident(), detail('a', [report()]))).toBe(true);
    expect(reportsLoaded(incident({ report_count: 2 }), detail('a', [report()]))).toBe(false);
    expect(reportsLoaded(incident(), detail('b', [report()]))).toBe(false);
    // An unreadable report never becomes a stored report, so there is nothing to wait for.
    expect(reportsLoaded(unreadable, detail('a', []))).toBe(true);
  });
});

it('explains each warning of the input checks, and never hides an unknown one', () => {
  const text = (code: string, message = 'raw message') => warningText({ severity: 'soft', code, message });
  expect(text('free_text_notes_present')).toContain('do not read');
  expect(text('injected_data')).toContain('injected test data');
  expect(text('missing_injury_count')).toContain('severe');
  expect(text('something_new')).toBe('raw message');
});
