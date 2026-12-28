/**
 * What the screen may say about the Laya adviser. The backend keeps the status of the newest answer for the mode that is
 * selected now, and sends none until that mode has answered. A status is never joined with another mode.
 */
import type { IncidentRecord, LayaBlock } from '../types/api';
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

export type Level = AdviserLine['level'];

/**
 * What a user may be told about one AI capability. Only a real model that gave a usable answer is "Available".
 * The stored answers of Laya are demonstration answers: the backend fills that store without the model. The store for
 * images holds real answers, and an image that is not in it goes to the real model.
 */
export function capability(engine: 'laya' | 'vision', mode: string, status: string | null | undefined, online: boolean): AdviserLine {
  if (!online) return { level: 'off', text: 'Not confirmed, backend offline' };
  if (mode === 'live' || (engine === 'vision' && mode === 'cache')) {
    if (!status) return { level: 'off', text: 'Not confirmed yet' };
    return status === 'ok' ? { level: 'ok', text: 'Available' } : { level: 'warn', text: 'Not responding correctly' };
  }
  return !status || status === 'ok'
    ? { level: 'off', text: 'Demonstration only' }
    : { level: 'warn', text: 'Demonstration only, last answer failed' };
}

/** Where the real Laya model runs, after "the model". */
export const LAYA_PLACE = { aws: 'on AWS', 'this computer': 'on this computer' } as const;

/**
 * Who gave the advice on a record. The server writes `simulated` as the device of an answer that no model gave. Records
 * from before 28 December 2026 name a real device in every mode, so for those only the present mode can be told.
 */
export function adviceSource(laya: Pick<LayaBlock, 'status' | 'device' | 'latency_ms'> | null | undefined, modeNow?: string): string {
  if (!laya) return '';
  const real = laya.device?.startsWith('aws');
  if (laya.status === 'ok' && real) return `The real Laya model on AWS gave this answer in ${(laya.latency_ms / 1000).toFixed(1)} seconds.`;
  if (real) return 'The real Laya model on AWS gave no answer.';
  if (laya.device === 'simulated') return 'This answer is simulated: no model ran, and the score is a fixed test value.';
  return modeNow === 'mock'
    ? 'Laya is in demonstration mode now, where the score is a fixed test value. The record does not say which mode gave this answer.'
    : '';
}

/** The level for several capabilities together: a problem first, then anything that is not confirmed. */
export const worstLevel = (levels: readonly Level[]): Level => (['warn', 'off'] as const).find((level) => levels.includes(level)) ?? 'ok';

/** The status of the newest image answer that the selected image mode gave. An answer of another mode does not count. */
export function visionStatusFor(incidents: readonly IncidentRecord[], mode: string | undefined): string | null {
  return incidents.findLast((incident) => incident.vision?.facts.mode === mode)?.vision?.facts.status ?? null;
}
