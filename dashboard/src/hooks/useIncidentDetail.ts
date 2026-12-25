import { useEffect, useState } from 'react';
import type { Case } from '../lib/cases';
import { reportsLoaded } from '../lib/reports';
import { ThrottledError, api } from '../services/api';
import type { IncidentDetail } from '../types/api';

export interface LoadedDetail {
  /** Null until every report of this case is loaded. */
  detail: IncidentDetail | null;
  /** Why loading failed. After two more tries nothing is repeated without a click, to stay within the request limit. */
  error: string | null;
  retry: () => void;
}

interface Answer {
  id: string;
  detail: IncidentDetail | null;
  /** The newest decision of the case when `detail` was loaded. */
  newest: string | undefined;
  error: string | null;
}

const RETRY_MS = 1500;

const reason = (failure: unknown) => {
  if (failure instanceof ThrottledError) return `The backend is busy. Try again in ${Math.ceil(failure.retryAfterMs / 1000)} seconds.`;
  return 'The reports of this case could not be loaded.';
};

/** The reports and check results of one case. The dashboard poll does not carry them, so they load when the case changes. */
export function useIncidentDetail({ incident, history, decision }: Case): LoadedDetail {
  const id = incident.incident_id;
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { report_count: reports } = incident;
  const newest = decision?.decision_id;
  useEffect(() => {
    // An answer for a case that is no longer open must not replace the one on screen.
    let wanted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (more: number) =>
      api.getIncident(id).then(
        (detail) => wanted && setAnswer({ id, detail, newest, error: null }),
        (failure: unknown) => {
          if (!wanted) return;
          if (more > 0 && !(failure instanceof ThrottledError)) timer = setTimeout(() => void load(more - 1), RETRY_MS);
          else setAnswer((last) => ({ ...(last?.id === id ? last : { id, detail: null, newest }), error: reason(failure) }));
        },
      );
    void load(2);
    return () => {
      wanted = false;
      clearTimeout(timer);
    };
  }, [id, reports, newest, attempt]);

  const own = answer?.id === id ? answer : null;
  // A replay can use the id of an older incident again, but never the id of its decisions.
  const same = own && (own.newest === newest || history.some((record) => record.decision_id === own.newest));
  return {
    detail: same && reportsLoaded(incident, own.detail) ? own.detail : null,
    error: own?.error ?? null,
    retry: () => setAttempt((count) => count + 1),
  };
}
