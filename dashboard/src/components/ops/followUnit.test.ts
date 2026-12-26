import { beforeEach, describe, expect, it } from 'vitest';
import { endLock, lockOnTrip } from './followUnit';
import { useOpsStore } from './opsStore';

const start = useOpsStore.getState();
const path = [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 2 }];
const trip = { id: 'fire-03', point: { x: 1, z: 0.5 }, track: { path } };

describe('lockOnTrip: a click on a vehicle in the 3D city', () => {
  beforeEach(() => useOpsStore.setState(start, true));

  it('follows a vehicle that is on a trip and asks for its whole route', () => {
    expect(lockOnTrip(trip)).toBe(true);
    const { following, focusPoint } = useOpsStore.getState();
    expect(following).toBe('fire-03');
    expect(focusPoint).toEqual({ x: 1, z: 0.5, around: path });
  });

  it('asks for the other ways too, so the whole choice is in the picture', () => {
    const other = [{ x: 0, z: 0 }, { x: -1, z: 1 }, { x: 1, z: 2 }];
    lockOnTrip({ ...trip, others: [{ points: other }] });
    expect(useOpsStore.getState().focusPoint?.around).toEqual([...path, ...other]);
  });

  it('leaves the camera alone for a vehicle that is parked', () => {
    const before = useOpsStore.getState();
    expect(lockOnTrip({ ...trip, track: null })).toBe(false);
    expect(useOpsStore.getState()).toBe(before);
  });

  it('keeps the open case open', () => {
    const selection = { kind: 'incident', id: 'inc-1' } as const;
    useOpsStore.setState({ selection });
    lockOnTrip(trip);
    expect(useOpsStore.getState().selection).toBe(selection);
  });

  it('moves the mark from another selected vehicle to this one', () => {
    useOpsStore.setState({ selection: { kind: 'resource', id: 'amb-01' } });
    lockOnTrip(trip);
    expect(useOpsStore.getState().selection).toEqual({ kind: 'resource', id: 'fire-03' });
    expect(useOpsStore.getState().following).toBe('fire-03');
  });

  it('frames the route again on a second click', () => {
    lockOnTrip(trip);
    const first = useOpsStore.getState().focusPoint;
    lockOnTrip(trip);
    expect(useOpsStore.getState().focusPoint).not.toBe(first);
  });
});

describe('endLock: the trip of the locked vehicle is over', () => {
  beforeEach(() => useOpsStore.setState(start, true));

  it('unlocks when the vehicle has no trip any more', () => {
    lockOnTrip(trip);
    endLock([{ id: 'amb-01', onTrip: true }, { id: 'fire-03', onTrip: false }]);
    expect(useOpsStore.getState().following).toBeNull();
  });

  it('keeps the lock during the trip, and while the vehicle is not in the data', () => {
    lockOnTrip(trip);
    endLock([{ id: 'fire-03', onTrip: true }]);
    endLock([]);
    expect(useOpsStore.getState().following).toBe('fire-03');
  });

  it('keeps the lock while the routes are loaded again', () => {
    lockOnTrip(trip);
    endLock([{ id: 'fire-03', onTrip: false }], true);
    expect(useOpsStore.getState().following).toBe('fire-03');
  });

  it('leaves a vehicle that is followed close up alone', () => {
    useOpsStore.setState({ following: 'fire-03', focusPoint: { x: 1, z: 1 } });
    endLock([{ id: 'fire-03', onTrip: false }]);
    expect(useOpsStore.getState().following).toBe('fire-03');
  });
});
