/** The note under the 3D city. It says what is simulated and what is illustrative, and credits the map data. */
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

export interface NotePart {
  text: string;
  href?: string;
}

/**
 * With live feeds no vehicle is simulated, so the note must not say so. No vehicle position is GPS in any
 * mode, so that part is true for both.
 */
export function noteParts(live: boolean): NotePart[] {
  return [
    { text: (live ? 'Unit positions are not GPS' : 'Simulated vehicles and stations, not GPS') + '. Roads and old-city outlines ' },
    { text: '© OpenStreetMap contributors · ODbL', href: OSM_COPYRIGHT_URL },
    { text: '. Other buildings, heights, trees, traffic and incident pictures are illustrative.' },
  ];
}

export const noteText = (live: boolean) =>
  noteParts(live)
    .map((part) => part.text)
    .join('');
