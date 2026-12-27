import { describe, expect, it } from 'vitest';
import { OSM_COPYRIGHT_URL, noteParts, noteText } from './note';

describe('the note under the 3D city', () => {
  it('says exactly what the approved text says for simulated sessions', () => {
    expect(noteText(false)).toBe(
      'Simulated vehicles and stations, not GPS. Roads and old-city outlines © OpenStreetMap contributors · ODbL. Other buildings, heights, trees, traffic and incident pictures are illustrative.',
    );
  });

  it('keeps the OpenStreetMap copyright link', () => {
    const link = noteParts(false).find((part) => part.href);
    expect(link).toEqual({ text: '© OpenStreetMap contributors · ODbL', href: OSM_COPYRIGHT_URL });
    expect(OSM_COPYRIGHT_URL).toBe('https://www.openstreetmap.org/copyright');
  });

  it('does not claim simulated vehicles with live feeds, where none are simulated', () => {
    const live = noteText(true);
    expect(live).not.toMatch(/simulated/i);
    expect(live).toMatch(/not GPS/);
    expect(live).toContain('© OpenStreetMap contributors · ODbL');
    expect(live).toContain('Other buildings, heights, trees, traffic and incident pictures are illustrative.');
    expect(noteParts(true).some((part) => part.href === OSM_COPYRIGHT_URL)).toBe(true);
  });
});
