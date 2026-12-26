import { useState, useEffect, useCallback, useRef } from 'react';
import { api, ThrottledError } from '../services/api';
import { latestDecisionByIncident } from '../lib/decisions';
import { chooseDefaultIncidentId } from '../lib/incidents';
import type {
  AuditEntry,
  DecisionRecord,
  FeedsResponse,
  IncidentRecord,
  LatencyPoint,
  NewIds,
  Resource,
  StatePayload,
} from '../types/api';

const LATENCY_RING_MAX = 30;
// Feeds refresh server-side every ~5 min. Polling them every tick would double the requests of an
// open dashboard for nothing, and the API guard counts every request.
const FEEDS_POLL_MS = 30_000;

export function useDashboardData(pollIntervalMs = 1500) {
  const [state, setState] = useState<StatePayload | null>(null);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(true);
  const [lastError, setLastError] = useState<string | null>(null);
  // The server answered 429 and asked us to wait. It is reachable, but the figures on screen are not being renewed.
  const [throttled, setThrottled] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [newIds, setNewIds] = useState<NewIds>({
    decisions: [],
    incidents: [],
    audit: [],
  });
  const [latencySeries, setLatencySeries] = useState<LatencyPoint[]>([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [feeds, setFeeds] = useState<FeedsResponse | null>(null);

  const prevIdsRef = useRef<{
    decisions: Set<string>;
    incidents: Set<string>;
    audit: Set<string>;
  }>({ decisions: new Set(), incidents: new Set(), audit: new Set() });
  const sigRef = useRef<Record<string, string>>({});
  const inFlightRef = useRef(false);
  const seqRef = useRef(0);
  const lastDecCountRef = useRef(-1);
  const lastFeedsAtRef = useRef(0);
  const pausedUntilRef = useRef(0);

  // A report can finish while a poll containing the previous session is still
  // in flight. Match its decision as well as its ID before handing selection back.
  const pendingReport = useRef<{ id: string; decisionId?: string; until: number } | null>(null);
  const selectReportedIncident = useCallback((id: string, decisionId?: string) => {
    pendingReport.current = { id, decisionId, until: Date.now() + 15000 };
    setSelectedIncidentId(id);
  }, []);
  const selectIncident = useCallback((id: string | null) => {
    pendingReport.current = null;
    setSelectedIncidentId(id);
  }, []);

  /** `fresh` replaces a request in flight, which can still answer with the state from before a write. */
  const fetchAll = useCallback(async (fresh = false) => {
    if (inFlightRef.current && !fresh) return;
    if (Date.now() < pausedUntilRef.current) return; // honouring a 429 Retry-After
    inFlightRef.current = true;
    const mySeq = ++seqRef.current;
    try {
      const bundle = await api.getDashboard(50);
      if (mySeq !== seqRef.current) return;
      const nextState = {...bundle.state, execution:bundle.execution};
      const incsRes = bundle.incidents.incidents;
      const decsRes = bundle.decisions.decisions;
      const resRes = bundle.resources.resources;
      const auditRes = bundle.audit.entries;

      const sig = {
        state: JSON.stringify(nextState),
        incidents: JSON.stringify(incsRes),
        decisions: JSON.stringify(decsRes),
        resources: JSON.stringify(resRes),
        audit: JSON.stringify(auditRes),
      };
      const prevSig = sigRef.current;
      if (prevSig.state !== sig.state) setState(nextState);
      if (prevSig.incidents !== sig.incidents) setIncidents(incsRes);
      if (prevSig.decisions !== sig.decisions) setDecisions(decsRes);
      if (prevSig.resources !== sig.resources) setResources(resRes);
      if (prevSig.audit !== sig.audit) setAuditEntries(auditRes);
      sigRef.current = sig;
      setIsConnected(true);
      setLastError(null);
      setThrottled(false);
      setLastUpdatedAt(Date.now());

      // NEW-row flash: set-diff against previous poll (skip first poll: no baseline)
      const prev = prevIdsRef.current;
      const hasBaseline = prev.decisions.size > 0 || prev.incidents.size > 0;
      const incIds = new Set(incsRes.map((i) => i.incident_id));
      const decIds = new Set(decsRes.map((d) => d.decision_id));
      const auditIds = new Set(auditRes.map((a) => a.entry_id));
      if (hasBaseline) {
        setNewIds({
          decisions: [...decIds].filter((id) => !prev.decisions.has(id)),
          incidents: [...incIds].filter((id) => !prev.incidents.has(id)),
          audit: [...auditIds].filter((id) => !prev.audit.has(id)),
        });
      }
      prevIdsRef.current = {
        decisions: decIds,
        incidents: incIds,
        audit: auditIds,
      };

      // Laya latency ring buffer — only push when decision count changes (avoids duplicate points)
      const latencies = decsRes
        .slice(-20)
        .map((d) => d.laya?.latency_ms)
        .filter((v): v is number => typeof v === 'number' && v >= 0);
      if (latencies.length > 0 && decsRes.length !== lastDecCountRef.current) {
        lastDecCountRef.current = decsRes.length;
        const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;
        setLatencySeries((prevSeries) => [
          ...prevSeries.slice(-(LATENCY_RING_MAX - 1)),
          { t: Date.now(), v: avg },
        ]);
      }

      const pending = pendingReport.current;
      if (pending && Date.now() < pending.until) {
        if (incsRes.some(incident => incident.incident_id === pending.id) &&
            (!pending.decisionId || decsRes.some(decision => decision.decision_id === pending.decisionId))) {
          pendingReport.current = null;
          setSelectedIncidentId(pending.id);
        }
      } else {
        pendingReport.current = null;
        setSelectedIncidentId(previous => chooseDefaultIncidentId(incsRes, previous));
      }

      // Feeds change on a minutes scale: poll them far slower than the dashboard bundle
      // The call is not awaited: a slow answer must not hold back the next dashboard poll.
      if (Date.now() - lastFeedsAtRef.current >= FEEDS_POLL_MS) {
        lastFeedsAtRef.current = Date.now();
        api.getFeeds().then(setFeeds, (feedsErr: unknown) => {
          // non-fatal: keep last snapshot; still honour a throttle
          if (feedsErr instanceof ThrottledError) {
            pausedUntilRef.current = Date.now() + feedsErr.retryAfterMs;
            setThrottled(true);
          }
        });
      }
    } catch (err: unknown) {
      if (mySeq !== seqRef.current) return;
      if (err instanceof ThrottledError) {
        // server is reachable; back off instead of flapping UNREACHABLE
        pausedUntilRef.current = Date.now() + err.retryAfterMs;
        setLastError(err.message);
        setThrottled(true);
        return;
      }
      setIsConnected(false);
      const msg = err instanceof Error ? err.message : String(err);
      setLastError(msg);
      setNewIds({ decisions: [], incidents: [], audit: [] });
    } finally {
      if (mySeq === seqRef.current) inFlightRef.current = false;
    }
  }, []);

  const manualRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await fetchAll(true);
    setIsRefreshing(false);
  }, [fetchAll]);

  // Polling loop (paused while the tab is hidden)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let mounted = true;
    const stop = () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
    const start = () => {
      stop();
      timerRef.current = setInterval(() => {
        if (mounted) void fetchAll();
      }, pollIntervalMs);
    };
    const run = async () => {
      if (mounted) await fetchAll();
    };
    const onVisibility = () => {
      if (!mounted) return;
      if (document.visibilityState === 'hidden') {
        stop();
      } else {
        void run();
        start();
      }
    };

    void run();
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      mounted = false;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchAll, pollIntervalMs]);

  const selectedIncident = incidents.find((i) => i.incident_id === selectedIncidentId) || null;
  const selectedDecision =
    (selectedIncidentId ? latestDecisionByIncident(decisions).get(selectedIncidentId) : null) ?? null;

  return {
    state,
    incidents,
    decisions,
    resources,
    auditEntries,
    selectedIncidentId,
    setSelectedIncidentId:selectIncident,
    selectReportedIncident,
    selectedIncident,
    selectedDecision,
    isConnected,
    lastError,
    throttled,
    isRefreshing,
    newIds,
    latencySeries,
    lastUpdatedAt,
    feeds,
    refresh: manualRefresh,
  };
}
