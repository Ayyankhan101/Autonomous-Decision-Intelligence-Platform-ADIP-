import { describe, expect, it } from 'vitest';
import type { ExecutionSnapshot, Resource, ResourceType, Zone } from '../../types/api';
import { executionJourneys, type Journey } from './journeys';
import { projectLL, unproject } from './opsData';
import { groupNear, stationName, stationText, stationsOf } from './stations';

const NORTH: [number, number] = [34.03504, 71.56141];
const resource = (resource_id: string, type: ResourceType, zone: Zone, at?: [number, number]) => ({ resource_id, type, zone, status: 'available', lat: at?.[0] ?? null, lon: at?.[1] ?? null }) as Resource;
const unit = (resource_id: string, station: [number, number], position = station, phase = 'available') => ({ resource_id, station, position, phase, incident_id: null, decision_id: null, destination: null, route: [], heading: null });
const simulated = (...units: ReturnType<typeof unit>[]) => executionJourneys({ updated_at: '', units } as unknown as ExecutionSnapshot);
const NONE: ReadonlyMap<string, Journey> = new Map();

describe('the stations of the map', () => {
  it('puts a station where the simulation says that the unit starts, not where the unit is now', () => {
    const [station] = stationsOf([resource('amb-01', 'ambulance', 'north')], simulated(unit('amb-01', NORTH, [34.02, 71.57], 'travelling')));
    const [lat, lon] = unproject(station);
    expect(lat).toBeCloseTo(NORTH[0], 6);
    expect(lon).toBeCloseTo(NORTH[1], 6);
  });
  it('has one station for units of one service that start at one place', () => {
    const units = [resource('amb-01', 'ambulance', 'north'), resource('amb-02', 'ambulance', 'north'), resource('fire-01', 'fire_truck', 'north')];
    const list = stationsOf(units, simulated(unit('amb-01', NORTH), unit('amb-02', NORTH, [34.02, 71.57]), unit('fire-01', NORTH)));
    expect(list.map((one) => [one.type, one.units])).toEqual([
      ['ambulance', [{ id: 'amb-01', home: true }, { id: 'amb-02', home: false }]],
      ['fire_truck', [{ id: 'fire-01', home: true }]],
    ]);
  });
  it('counts a unit that is assigned but still at the station as in, and one that leaves as out', () => {
    const units = [resource('amb-01', 'ambulance', 'north'), resource('amb-02', 'ambulance', 'north')];
    const [station] = stationsOf(units, simulated(unit('amb-01', NORTH, NORTH, 'assigned'), unit('amb-02', NORTH, NORTH, 'dispatched')));
    expect(station.units.map((one) => one.home)).toEqual([true, false]);
  });
  it('has no station when nothing says where one is', () => {
    expect(stationsOf([resource('amb-01', 'ambulance', 'north')], NONE)).toEqual([]);
  });
  it('uses the fixed places of the live fleet and does not say who is in', () => {
    const [station] = stationsOf([resource('amb-nsh-01', 'ambulance', 'north', [34.04, 71.56])], NONE);
    const [x, z] = projectLL(34.04, 71.56);
    expect(station).toMatchObject({ x, z, simulated: false, units: [{ id: 'amb-nsh-01', home: null }] });
  });
  it('keeps two places of one service in one zone apart', () => {
    const units = [resource('fire-1', 'fire_truck', 'central', [34.0055, 71.572]), resource('fire-2', 'fire_truck', 'central', [34.014, 71.58])];
    expect(stationsOf(units, NONE)).toHaveLength(2);
  });
});

describe('the words of a station', () => {
  const at = { id: 'a', x: 0, z: 0, zone: 'north' as Zone };
  it('says that it is simulated, and whether its unit is in', () => {
    const one = { ...at, type: 'ambulance' as const, simulated: true, units: [{ id: 'amb-01', home: true }] };
    expect(stationText(one)).toBe('Ambulance station, North Sector (simulated) · AMB-01 is in now');
    expect(stationText({ ...one, units: [{ id: 'amb-01', home: false }] })).toBe('Ambulance station, North Sector (simulated) · AMB-01 is out');
  });
  it('counts the units of a larger station', () => {
    const units = [{ id: 'fire-01', home: true }, { id: 'fire-02', home: false }];
    expect(stationText({ ...at, type: 'fire_truck', simulated: true, units })).toBe('Fire station, North Sector (simulated) · 1 of 2 units in now · FIRE-01 in, FIRE-02 out');
  });
  it('does not call a place of the live fleet simulated or checked', () => {
    expect(stationText({ ...at, type: 'police_unit', simulated: false, units: [{ id: 'pol-nsh-01', home: null }] })).toBe('Police station, North Sector (place not verified) · Based here: POL-NSH-01');
  });
});

describe('the name of a station on the 3D city', () => {
  it('says that the place is made up, or that nobody has checked it', () => {
    expect(stationName({ type: 'fire_truck', simulated: true })).toBe('Fire station (simulated)');
    expect(stationName({ type: 'police_unit', simulated: false })).toBe('Police station (place not verified)');
  });
});

describe('things that are too near to each other', () => {
  it('go into the group of the first one that is near, and keep their order', () => {
    expect(groupNear([0, 5, 30, 8, 33], (a, b) => Math.abs(a - b) < 10)).toEqual([[0, 5, 8], [30, 33]]);
  });
});
