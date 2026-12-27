import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentRecord, Priority, Resource, ResourceType, Zone } from '../../types/api';
import type { Journey } from '../ops/journeys';
import { entityPos, type OpsSnapshot } from '../ops/opsData';
import { finalize } from '../ops/opsRouter';
import type { OpsLayerVisibility } from '../ops/opsStore';
import { buildCityModel, type CityInput } from './model';

const incident = (over: Partial<IncidentRecord> = {}): IncidentRecord => ({
  incident_id: 'inc-1',
  incident_type: 'fire',
  zone: 'central',
  lifecycle: 'active',
  validation_status: 'valid',
  first_seen_simulated: '2026-01-01T00:00:00Z',
  latest_simulated: '2026-01-01T00:00:00Z',
  source_ids: ['s1'],
  report_count: 1,
  assigned_resource_ids: [],
  lat: 34.007,
  lon: 71.575,
  ...over,
});
const unit = (over: Partial<Resource> = {}): Resource => ({
  resource_id: 'fire-01',
  type: 'fire_truck',
  zone: 'central',
  status: 'available',
  ...over,
});
const decision = (over: Partial<DecisionRecord> = {}) =>
  ({
    decision_id: 'd1',
    incident_id: 'inc-1',
    state: 'AUTO_APPROVED',
    priority: 'HIGH' as Priority,
    assigned_resource_ids: [],
    matched_rules: [],
    signals: {},
    ...over,
  }) as unknown as DecisionRecord;

const TRACK = finalize([
  { x: 0, z: 0 },
  { x: 0.2, z: 0 },
])!;
const journey = (over: Partial<Journey> = {}): Journey =>
  ({
    id: 'fire-01',
    incident: 'inc-1',
    decision: 'd1',
    from: { x: 0, z: 0 },
    to: { x: 0.2, z: 0 },
    start: '',
    mock: true,
    point: { x: 0.1, z: 0, heading: Math.PI / 2 },
    track: TRACK,
    progress: 0.5,
    source: 'Simulation',
    duration: 30,
    distance: 100,
    reason: 'travelling',
    ...over,
  }) as Journey;

const LAYERS: OpsLayerVisibility = { zones: true, buildings: true, incidents: true, resources: true };
const TYPES = {
  ambulance: true,
  fire_truck: true,
  police_unit: true,
  flood_response_unit: true,
  traffic_management_unit: true,
} satisfies Record<ResourceType, boolean>;

function input(over: Omit<Partial<CityInput>, 'snapshot'> & { snapshot?: Partial<OpsSnapshot> } = {}): CityInput {
  const { snapshot, ...rest } = over;
  return {
    snapshot: {
      state: { feed_mode: 'mock', running: true } as OpsSnapshot['state'],
      incidents: [incident()],
      decisions: [decision()],
      resources: [unit()],
      auditEntries: [],
      ...snapshot,
    },
    journeys: new Map(),
    session: 3,
    selection: null,
    following: null,
    quiet: false,
    layers: LAYERS,
    resourceTypes: TYPES,
    zoneFocus: null,
    search: '',
    ...rest,
  };
}

describe('incidents', () => {
  it('draws an incident at its real place, the same as the 2D map', () => {
    const { pins } = buildCityModel(input());
    const at = entityPos(34.007, 71.575, 'central', 'inc-1');
    expect(pins).toHaveLength(1);
    expect([pins[0].x, pins[0].z]).toEqual([at.x, at.z]);
    expect(pins[0].open).toBe(true);
  });

  it('draws nothing when there is nothing: no incident, vehicle or station is invented', () => {
    const model = buildCityModel(input({ snapshot: { incidents: [], decisions: [], resources: [] } }));
    expect(model.pins).toEqual([]);
    expect(model.units).toEqual([]);
    expect(model.routes).toEqual([]);
    expect(model.clearings).toEqual([]);
  });

  it('leaves out a closed incident, unless it is the selected one', () => {
    const closed = incident({ incident_id: 'inc-2', lifecycle: 'resolved' });
    const snapshot = { incidents: [incident(), closed] };
    expect(buildCityModel(input({ snapshot })).pins.map((p) => p.id)).toEqual(['inc-1']);
    const selected = buildCityModel(input({ snapshot, selection: { kind: 'incident', id: 'inc-2' } }));
    expect(selected.pins.map((p) => p.id)).toEqual(['inc-1', 'inc-2']);
    expect(selected.pins[1].open).toBe(false);
    expect(selected.pins[1].selected).toBe(true);
    // a closed incident has nothing to keep clear: one open incident and one parked unit do
    expect(selected.clearings).toHaveLength(2);
  });

  it('leaves out a report that could not be read: its place is a filler value', () => {
    const unreadable = incident({ incident_id: 'inc-3', validation_status: 'hard_rejected', source_ids: [] });
    expect(buildCityModel(input({ snapshot: { incidents: [unreadable] } })).pins).toEqual([]);
  });

  it('with live feeds draws only incidents that have a place', () => {
    const state = { feed_mode: 'live' } as OpsSnapshot['state'];
    const noPlace = incident({ incident_id: 'inc-4', lat: null, lon: null });
    const model = buildCityModel(input({ snapshot: { state, incidents: [incident(), noPlace] } }));
    expect(model.pins.map((p) => p.id)).toEqual(['inc-1']);
    expect(model.live).toBe(true);
  });

  it('names the priority of the latest decision in words', () => {
    const [pin] = buildCityModel(input()).pins;
    expect(pin.priority).toBe('HIGH');
    expect(pin.label).toContain('Fire');
    expect(pin.label).toContain('High priority');
    const none = buildCityModel(input({ snapshot: { decisions: [] } })).pins[0];
    expect(none.priority).toBeNull();
    expect(none.label).toContain('No decision yet');
  });

  it('says a held case is held, as a word and not only as a colour', () => {
    const held = decision({ state: 'HOLD_FOR_HUMAN' });
    expect(buildCityModel(input({ snapshot: { decisions: [held] } })).pins[0].label).toContain('On hold');
  });

  it('marks the selected incident and only that one', () => {
    const second = incident({ incident_id: 'inc-2', incident_type: 'flood' });
    const model = buildCityModel(input({ snapshot: { incidents: [incident(), second] }, selection: { kind: 'incident', id: 'inc-2' } }));
    expect(model.pins.map((p) => [p.id, p.selected])).toEqual([
      ['inc-1', false],
      ['inc-2', true],
    ]);
  });

  it('follows the incident layer and the zone focus of the HUD', () => {
    const north = incident({ incident_id: 'inc-5', zone: 'north' as Zone, lat: null, lon: null });
    const two = { incidents: [incident(), north] };
    expect(buildCityModel(input({ snapshot: two, layers: { ...LAYERS, incidents: false } })).pins).toEqual([]);
    expect(buildCityModel(input({ snapshot: two, zoneFocus: 'north' })).pins.map((p) => p.id)).toEqual(['inc-5']);
  });

  it('dims what the search does not match', () => {
    const model = buildCityModel(input({ search: 'flood' }));
    expect(model.pins[0].dimmed).toBe(true);
    expect(buildCityModel(input({ search: 'inc-1' })).pins[0].dimmed).toBe(false);
  });
});

describe('units', () => {
  it('puts a moving unit where the server says it is', () => {
    const model = buildCityModel(input({ journeys: new Map([['fire-01', journey()]]) }));
    expect(model.units).toHaveLength(1);
    expect(model.units[0].point).toEqual({ x: 0.1, z: 0, heading: Math.PI / 2 });
    expect(model.units[0].onTrip).toBe(true);
    expect(model.units[0].parked).toBe(false);
    expect(model.trips.map((u) => u.id)).toEqual(['fire-01']);
  });

  it('puts a unit without a journey at its own station', () => {
    const model = buildCityModel(input({ snapshot: { resources: [unit({ lat: 34.0055, lon: 71.572 })] } }));
    const at = entityPos(34.0055, 71.572, 'central', 'fire-01', 0.006);
    expect([model.units[0].point.x, model.units[0].point.z]).toEqual([at.x, at.z]);
    expect(model.units[0].parked).toBe(true);
    expect(model.units[0].onTrip).toBe(false);
    expect(model.trips).toEqual([]);
  });

  it('draws one unit per resource of the snapshot, none more', () => {
    const resources = [unit(), unit({ resource_id: 'amb-01', type: 'ambulance' })];
    const journeys = new Map([['ghost-99', journey({ id: 'ghost-99' })]]);
    const model = buildCityModel(input({ snapshot: { resources }, journeys }));
    expect(model.units.map((u) => u.id)).toEqual(['fire-01', 'amb-01']);
  });

  it('gives parked units at one station their own place', () => {
    const resources = [unit({ resource_id: 'b' }), unit({ resource_id: 'a' }), unit({ resource_id: 'c', zone: 'north' })];
    const model = buildCityModel(input({ snapshot: { resources: resources.map((r) => ({ ...r, lat: 34.007, lon: 71.575 })) } }));
    const slots = Object.fromEntries(model.units.map((u) => [u.id, u.slot]));
    expect(new Set(Object.values(slots)).size).toBe(3);
  });

  it('keeps a parked unit in its place when another unit of its station leaves', () => {
    const at = entityPos(34.007, 71.575, 'central', 'b', 0.006);
    const resources = ['a', 'b', 'c'].map((id) => unit({ resource_id: id, lat: 34.007, lon: 71.575 }));
    const station = { x: at.x, z: at.z };
    const parked = buildCityModel(input({ snapshot: { resources } }));
    const away = buildCityModel(input({ snapshot: { resources }, journeys: new Map([['a', journey({ id: 'a', from: station })]]) }));
    const slot = (m: ReturnType<typeof buildCityModel>, id: string) => m.units.find((u) => u.id === id)!.slot;
    expect(slot(away, 'b')).toBe(slot(parked, 'b'));
    expect(slot(away, 'c')).toBe(slot(parked, 'c'));
  });

  it('says when the place of a unit was estimated from its zone', () => {
    const [a] = buildCityModel(input()).units;
    expect(a.label).toContain('place estimated from the zone');
    const b = buildCityModel(input({ snapshot: { resources: [unit({ lat: 34.007, lon: 71.575 })] } })).units[0];
    expect(b.label).not.toContain('estimated from the zone');
  });

  it('with live feeds draws only units that have a place', () => {
    const state = { feed_mode: 'live' } as OpsSnapshot['state'];
    const resources = [unit({ lat: 34.0055, lon: 71.572 }), unit({ resource_id: 'amb-01', lat: null, lon: null })];
    expect(buildCityModel(input({ snapshot: { state, resources } })).units.map((u) => u.id)).toEqual(['fire-01']);
  });

  it('honours the unit layer and the unit type filter', () => {
    const resources = [unit(), unit({ resource_id: 'amb-01', type: 'ambulance' })];
    expect(buildCityModel(input({ snapshot: { resources }, layers: { ...LAYERS, resources: false } })).units).toEqual([]);
    const model = buildCityModel(input({ snapshot: { resources }, resourceTypes: { ...TYPES, ambulance: false } }));
    expect(model.units.map((u) => u.id)).toEqual(['fire-01']);
  });

  it('dims units of other zones when a zone is focused', () => {
    const resources = [unit(), unit({ resource_id: 'amb-01', type: 'ambulance', zone: 'north' as Zone })];
    const model = buildCityModel(input({ snapshot: { resources }, zoneFocus: 'north' }));
    expect(model.units.map((u) => [u.id, u.dimmed])).toEqual([
      ['fire-01', true],
      ['amb-01', false],
    ]);
  });

  it('marks the selected and the followed unit', () => {
    const model = buildCityModel(input({ selection: { kind: 'resource', id: 'fire-01' }, following: 'fire-01' }));
    expect(model.units[0].selected).toBe(true);
    expect(model.units[0].followed).toBe(true);
  });
});

describe('honest movement', () => {
  it('blends only trips of the simulation, towards the latest sample', () => {
    const blends = (over: Partial<Journey>) => buildCityModel(input({ journeys: new Map([['fire-01', journey(over)]]) })).units[0].blend;
    expect(blends({})).toEqual({ key: '3/fire-01/inc-1/out', target: 0.2 * 0.5 });
    // Leaving, driving and arriving are one movement: the vehicle does not jump when the phase changes.
    for (const reason of ['dispatched', 'arrived', 'responding']) expect(blends({ reason })!.key).toBe('3/fire-01/inc-1/out');
    expect(blends({ reason: 'returning' })!.key).toBe('3/fire-01/inc-1/back');
    expect(blends({ source: 'OSRM' })).toBeNull();
    expect(blends({ track: null })).toBeNull();
  });

  it('says what the simulation says about the unit, and nothing for an estimate', () => {
    const [unit] = buildCityModel(input({ journeys: new Map([['fire-01', journey({ progress: 1 })]]) })).units;
    expect([unit.phase, unit.metresLeft, unit.secondsLeft]).toEqual(['travelling', 100, 30]); // progress alone is not an arrival
    const [estimate] = buildCityModel(input({ journeys: new Map([['fire-01', journey({ source: 'OSRM', reason: 'arrived' })]]) })).units;
    expect([estimate.phase, estimate.metresLeft, estimate.secondsLeft]).toEqual(['', null, null]);
  });

  it('gives the vehicles of one incident a place in a row', () => {
    const resources = ['a', 'b', 'c'].map((id) => unit({ resource_id: id }));
    const journeys = new Map([
      ['a', journey({ id: 'a' })],
      ['b', journey({ id: 'b' })],
      ['c', journey({ id: 'c', incident: 'inc-9' })],
    ]);
    const { units } = buildCityModel(input({ snapshot: { resources }, journeys }));
    expect(units.map((u) => [u.row, u.rows])).toEqual([
      [0, 2],
      [1, 2],
      [0, 1],
    ]);
  });

  it('flashes the lights while a unit is on its way or at work', () => {
    const lights = (reason: string) =>
      buildCityModel(input({ journeys: new Map([['fire-01', journey({ reason })]]) })).units[0].lights;
    expect(lights('travelling')).toBe(true);
    expect(lights('responding')).toBe(true);
    expect(lights('returning')).toBe(false);
    expect(lights('available')).toBe(false);
  });
});

describe('routes', () => {
  it('draws only routes that the server or the router gave, from the journeys', () => {
    const journeys = new Map([
      ['fire-01', journey()],
      ['amb-01', journey({ id: 'amb-01', track: null, point: null })],
    ]);
    const resources = [unit(), unit({ resource_id: 'amb-01', type: 'ambulance' })];
    const model = buildCityModel(input({ snapshot: { resources }, journeys }));
    expect(model.routes.map((r) => r.unit)).toEqual(['fire-01']);
    expect(model.routes[0].points).toEqual(TRACK.path);
    expect(model.routes[0].sketch).toBe(false);
  });

  it('marks a sketch as a sketch', () => {
    const journeys = new Map([['fire-01', journey({ source: 'Street sketch' })]]);
    expect(buildCityModel(input({ journeys })).routes[0].sketch).toBe(true);
  });

  it('emphasises the route of the selected incident, and hides it until the Presenter has reached the choice of a unit', () => {
    const journeys = new Map([['fire-01', journey()]]);
    const sel = { kind: 'incident', id: 'inc-1' } as const;
    expect(buildCityModel(input({ journeys, selection: sel })).routes[0].emphasised).toBe(true);
    expect(buildCityModel(input({ journeys, selection: sel, quiet: true })).routes).toEqual([]);
    expect(buildCityModel(input({ journeys })).routes[0].emphasised).toBe(false);
  });
  it('draws an incident without a priority until the Presenter has told it', () => {
    const [told] = buildCityModel(input({})).pins;
    const [untold] = buildCityModel(input({ untold: 'inc-1' })).pins;
    expect(told.letter).not.toBe('');
    expect([untold.letter, untold.priority]).toEqual(['', null]);
    expect(untold.color).not.toBe(told.color);
  });

  it('emphasises the route of the selected or followed unit', () => {
    const journeys = new Map([['fire-01', journey()]]);
    expect(buildCityModel(input({ journeys, selection: { kind: 'resource', id: 'fire-01' } })).routes[0].emphasised).toBe(true);
    expect(buildCityModel(input({ journeys, following: 'fire-01', quiet: true })).routes[0].emphasised).toBe(true);
  });

  it('gives a route its traffic and time, and the other ways only for the followed or selected unit', () => {
    const others = [{ points: [{ x: 0, z: 0 }, { x: 0.1, z: 0.1 }, { x: 0.2, z: 0 }], traffic: [2, 0], seconds: 45 }];
    const journeys = new Map([['fire-01', journey({ traffic: [1], whole: 30, others })]]);
    const plain = buildCityModel(input({ journeys, selection: { kind: 'incident', id: 'inc-1' } }));
    expect(plain.routes[0]).toMatchObject({ traffic: [1], seconds: 30, others: [] });
    expect(buildCityModel(input({ journeys, following: 'fire-01' })).routes[0].others).toEqual(others);
    expect(buildCityModel(input({ journeys, selection: { kind: 'resource', id: 'fire-01' } })).routes[0].others).toEqual(others);
    expect(plain.units[0].others).toEqual(others); // the camera needs them before the unit is followed
  });

  it('draws no route of a unit that is not drawn', () => {
    const journeys = new Map([['fire-01', journey()]]);
    expect(buildCityModel(input({ journeys, layers: { ...LAYERS, resources: false } })).routes).toEqual([]);
  });
});

describe('where open ground is kept for the scene', () => {
  it('lists the place of every open incident that is drawn and of every parked unit', () => {
    const model = buildCityModel(input());
    expect(model.clearings).toEqual([
      { x: model.pins[0].x, z: model.pins[0].z },
      { x: model.units[0].point.x, z: model.units[0].point.z },
    ]);
  });
});

describe('the case and the zone filter of City Operations', () => {
  const two = { incidents: [incident(), incident({ incident_id: 'inc-2', zone: 'north' as Zone, lat: null, lon: null })] };
  it('marks the open case, also while a unit is selected (Follow)', () => {
    const model = buildCityModel(input({ snapshot: two, caseId: 'inc-2', selection: { kind: 'resource', id: 'fire-01' } }));
    expect(model.pins.map((p) => [p.id, p.selected])).toEqual([
      ['inc-1', false],
      ['inc-2', true],
    ]);
  });

  it('draws only the incidents of the filtered zone, and the open case', () => {
    const ids = (zone: string | null, caseId: string | null) => buildCityModel(input({ snapshot: two, zone, caseId })).pins.map((p) => p.id);
    expect(ids('central', null)).toEqual(['inc-1']);
    expect(ids('central', 'inc-2')).toEqual(['inc-1', 'inc-2']);
    expect(ids('all', null)).toEqual(['inc-1', 'inc-2']);
    expect(ids(null, null)).toEqual(['inc-1', 'inc-2']);
  });

  it('does not draw a closed case, as the 2D map does not', () => {
    const closed = { incidents: [incident({ lifecycle: 'resolved' })] };
    expect(buildCityModel(input({ snapshot: closed, caseId: 'inc-1' })).pins).toEqual([]);
    expect(buildCityModel(input({ snapshot: closed, selection: { kind: 'incident', id: 'inc-1' } })).pins).toHaveLength(1);
  });
});

describe('the stations of the 3D city', () => {
  it('are where the vehicles start, also while the vehicle is away', () => {
    const { stations } = buildCityModel(input({ snapshot: { resources: [unit()] }, journeys: new Map([['fire-01', journey()]]) }));
    expect(stations).toMatchObject([{ type: 'fire_truck', x: 0, z: 0, simulated: true, units: [{ id: 'fire-01', home: false }] }]);
  });
  it('go with the type of unit that is hidden', () => {
    const { stations } = buildCityModel(input({ snapshot: { resources: [unit()] }, journeys: new Map([['fire-01', journey()]]), resourceTypes: { ...TYPES, fire_truck: false } }));
    expect(stations).toEqual([]);
  });
});
