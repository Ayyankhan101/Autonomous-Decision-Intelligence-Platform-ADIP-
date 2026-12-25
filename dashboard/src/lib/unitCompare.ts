import { RESOURCE_TYPE_LABEL } from '../components/ops/opsData';
import type { DecisionRecord, ResourceStatus, ResourceType, Zone } from '../types/api';
import { isHeld } from './cases';

export interface CompareRow {
  id: string;
  label: string;
  type: string;
  zone: Zone;
  /** The status of the unit when the choice was made. */
  status: string;
  /** Null when the record has no road times at all. */
  time: string | null;
  chosen: boolean;
  /** The reason as the backend stored it. */
  reason: string;
  note: string | null;
}

export interface UnitComparison {
  /** Set when there is no table. It says why. */
  why: string | null;
  rows: CompareRow[];
  showTime: boolean;
  ranking: string | null;
  source: string | null;
  /** "Shortest estimated road time" is the only ranking claim, and only when the stored reason says it. */
  claim: string | null;
  substitution: string | null;
  shortages: string[];
  limits: string;
}

const STATUS: Record<ResourceStatus, string> = { available: 'Free', assigned: 'Assigned', busy: 'Busy', offline: 'Offline' };
const LIMITS = 'Unit positions and availability are simulated.';

const typeName = (type: ResourceType) => RESOURCE_TYPE_LABEL[type].toLowerCase();

/** The allocator ranks the free units of the type that it needs. Units of other types are listed, not ranked against them. */
function ranking(review: NonNullable<DecisionRecord['unit_review']>): string | null {
  switch (review.ranking) {
    case 'road_time': {
      const chosen = [...new Set(review.units.filter((unit) => unit.selected).map((unit) => unit.type))];
      if (chosen.length !== 1) return 'Units were ordered by estimated road time within each type.';
      const first = `Units of the chosen type (${typeName(chosen[0])}) were ordered by estimated road time.`;
      return new Set(review.units.map((unit) => unit.type)).size > 1 ? `${first} Units of other types are listed but were not ranked against them.` : first;
    }
    case 'zone_then_id':
      return ['Units were not ranked by road time. They were ordered by zone, then unit ID.', review.fallback_reason].filter(Boolean).join(' ');
    case 'eco_score':
      return 'Units were ranked by eco score.';
    default:
      return null;
  }
}

function source(review: NonNullable<DecisionRecord['unit_review']>): string | null {
  if (review.ranking !== 'road_time') return null;
  const base = 'Estimated road time: OSRM/OpenStreetMap, free-flow, no live traffic';
  if (review.position_source === 'simulation') return `${base}, from simulated unit positions.`;
  if (review.position_source === 'station_and_report') return `${base}, from station and report coordinates.`;
  return `${base}.`;
}

function missing(decision: DecisionRecord): string {
  if (isHeld(decision)) {
    return 'Units were not compared. The case was held for a person, and units are compared after a person approves.';
  }
  if (decision.state === 'REJECTED_INPUT') return 'Units were not compared. The report failed the input checks, so it was not used.';
  return 'This record has no unit comparison.';
}

/**
 * The unit comparison of one decision record, in words that the stored data supports. No distance is
 * stored, so none is shown. `heldIds` are the units that the pool still holds for the case.
 */
export function unitComparison(decision: DecisionRecord, heldIds?: readonly string[]): UnitComparison {
  const review = decision.unit_review;
  const empty = { rows: [], showTime: false, ranking: null, source: null, claim: null, substitution: null, shortages: [], limits: LIMITS };
  if (!review) return { ...empty, why: missing(decision) };

  const shortages = review.unavailable_types.map((type) => `No ${type.replaceAll('_', ' ')} available`);
  const substitution = review.type_substitution ?? null;
  if (review.units.length === 0) return { ...empty, why: 'The stored comparison lists no units.', shortages, substitution };

  const showTime = review.ranking === 'road_time' && review.units.some((unit) => unit.estimated_travel_s != null);
  const picked = review.units.filter((unit) => unit.selected);
  const rows = [...picked, ...review.units.filter((unit) => !unit.selected)].map((unit): CompareRow => ({
    id: unit.resource_id,
    label: unit.resource_id.toUpperCase(),
    type: RESOURCE_TYPE_LABEL[unit.type],
    zone: unit.zone,
    status: STATUS[unit.status],
    time: !showTime ? null : unit.estimated_travel_s != null ? `${(unit.estimated_travel_s / 60).toFixed(1)} min` : unit.status !== 'available' ? 'Not free' : 'No estimate',
    chosen: unit.selected,
    reason: unit.reason,
    note: unit.selected && heldIds && !heldIds.includes(unit.resource_id) ? 'No longer held for this case.' : null,
  }));
  // Never for two types: the other type may have a shorter time, and the allocator does not compare across types.
  const fastest =
    review.ranking === 'road_time' && picked.length === 1 && picked[0].reason_code === 'selected_fastest' && new Set(review.units.map((unit) => unit.type)).size === 1;
  return {
    why: null,
    rows,
    showTime,
    ranking: ranking(review),
    source: source(review),
    claim: fastest ? `The chosen ${typeName(picked[0].type)} has the shortest estimated road time among the free units of its type that have an estimate.` : null,
    substitution,
    shortages,
    limits: LIMITS,
  };
}
