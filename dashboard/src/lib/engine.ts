/**
 * What the screen may say about the Laya adviser. The backend keeps the status of the newest answer for the mode that is
 * selected now, and sends none until that mode has answered. A status is never joined with another mode.
 */
import type { IncidentRecord } from '../types/api';
import { words } from './story';

const MODE_NAME: Record<string, string> = { mock: 'Mock', cache: 'Cached', live: 'Live' };
const MODE_PHRASE: Record<string, string> = { mock: 'Mock answers, not a live model', cache: 'Stored answers', live: 'Live model' };

export interface AdviserLine {
  /** `off` is grey: nothing is known to be working. Only a usable answer of the live model is `ok`. */
  level: 'ok' | 'warn' | 'off';
  text: string;
}

export function adviserLine(mode: string, status: string | null | undefined): AdviserLine {
  if (!status) return { level: 'off', text: `${MODE_NAME[mode] ?? words(mode)} mode selected. No answer from it yet.` };
  const text = `${MODE_PHRASE[mode] ?? words(mode)}. Last answer: ${words(status)}.`;
  return { level: status !== 'ok' ? 'warn' : mode === 'live' ? 'ok' : 'off', text };
}

/** The short form, for the header and the Settings page. */
export const adviserStatusWord = (status: string | null | undefined) => (status ? words(status) : 'no answer yet');

/** The status of the newest image answer that the selected image mode gave. An answer of another mode does not count. */
export function visionStatusFor(incidents: readonly IncidentRecord[], mode: string | undefined): string | null {
  return incidents.findLast((incident) => incident.vision?.facts.mode === mode)?.vision?.facts.status ?? null;
}
