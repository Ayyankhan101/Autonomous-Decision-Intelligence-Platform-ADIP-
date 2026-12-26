import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MapPin, X } from 'lucide-react';
import { useCan } from '../hooks/useAccess';
import { isPausedError } from '../lib/clock';
import { api } from '../services/api';
import type { IncidentType, Zone } from '../types/api';
import { INCIDENT_TYPE_LABEL } from './ops/opsData';
import type { MapPoint } from './PeshawarMap';

interface ReportDialogProps {
  /** False while the operator chooses a place on the map. The form keeps what was typed. */
  open: boolean;
  /** A place chosen on the map. Without one the backend estimates it near the centre of the zone. */
  point: MapPoint | null;
  /** Simulated travel is on, so the place decides if a unit can reach it. */
  travelOn: boolean;
  onChoosePoint: () => void;
  onClearPoint: () => void;
  onClose: () => void;
  onReported: (incidentId: string, decisionId?: string) => void;
}

const ZONES: Zone[] = ['north', 'south', 'east', 'west', 'central'];

/** The only way an incident starts: a person reports it. The native dialog traps focus and closes on Escape. */
export function ReportDialog({ open, point, travelOn, onChoosePoint, onClearPoint, onClose, onReported }: ReportDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [type, setType] = useState<IncidentType>('accident');
  const [zone, setZone] = useState<Zone>('north');
  const [severity, setSeverity] = useState('moderate');
  const [notes, setNotes] = useState('');
  const [conflicting, setConflicting] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  /** A person paused the simulation, and the backend then takes no report. */
  const [paused, setPaused] = useState(false);
  const resumes = useCan('simulate') && paused;

  useEffect(() => {
    const element = dialog.current;
    if (open && !element?.open) element?.showModal();
    if (!open && element?.open) element.close();
  }, [open]);
  // The element must close before it leaves the page. Otherwise the keyboard focus does not go back.
  const cancel = () => dialog.current?.close();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError('');
    try {
      if (resumes) await api.resumeSimulation();
      const result = await api.injectIncident({
        incident_type: type,
        zone: point?.zone ?? zone,
        ...(point && { lat: point.lat, lon: point.lon }),
        severity,
        notes: notes.trim() || undefined,
        multi_report: conflicting,
      });
      if (!result.incident_id) throw new Error('The backend accepted the report but returned no incident.');
      onReported(result.incident_id, result.decision_ids.at(-1));
    } catch (failure) {
      setPaused(isPausedError(failure));
      setError(failure instanceof Error ? failure.message : String(failure));
      setSending(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="px report-dialog"
      aria-labelledby="report-title"
      onClose={() => {
        if (open) onClose();
      }}
      onCancel={(event) => {
        if (sending) event.preventDefault();
      }}
    >
      <form onSubmit={(event) => void submit(event)}>
        <header>
          <div>
            <h2 id="report-title">Report an incident</h2>
            <p className="soft">This is a simulation. The report does not reach a real emergency service.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" disabled={sending} onClick={cancel}>
            <X size={18} aria-hidden />
          </button>
        </header>
        <div className="grid2">
          <label className="field">
            <span>What happened</span>
            <select value={type} onChange={(event) => setType(event.target.value as IncidentType)}>
              {Object.entries(INCIDENT_TYPE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>How serious</span>
            <select value={severity} onChange={(event) => setSeverity(event.target.value)}>
              <option value="minor">Minor</option>
              <option value="moderate">Moderate</option>
              <option value="severe">Severe</option>
            </select>
          </label>
          <label className="field">
            <span>Zone</span>
            <select value={point?.zone ?? zone} disabled={!!point} onChange={(event) => setZone(event.target.value as Zone)}>
              {ZONES.map((value) => (
                <option key={value} value={value}>
                  {value[0].toUpperCase() + value.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Place on the map (optional)</span>
            {point ? (
              <p className="picked-point">
                <MapPin size={14} aria-hidden /> {point.lat.toFixed(3)}, {point.lon.toFixed(3)}
                <button
                  type="button"
                  className="link"
                  disabled={sending}
                  onClick={() => {
                    setZone(point.zone);
                    onClearPoint();
                  }}
                >
                  Remove
                </button>
              </p>
            ) : (
              <>
                <button type="button" className="btn" disabled={sending} onClick={onChoosePoint}>
                  <MapPin size={14} aria-hidden /> Choose on the map
                </button>
                <p className="soft">
                  Without one, the backend estimates a place near the centre of the zone.
                  {travelOn && ' The simulated unit then usually stops on the nearest road.'}
                </p>
              </>
            )}
          </div>
        </div>
        <label className="field">
          <span>Note (optional)</span>
          <textarea
            rows={2}
            value={notes}
            placeholder="What did the caller say?"
            onChange={(event) => setNotes(event.target.value)}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={conflicting} onChange={(event) => setConflicting(event.target.checked)} />
          <span>
            Add a second report that disagrees
            <small>For testing. The case will be held for a person.</small>
          </span>
        </label>
        {error && (
          <p className="err" role="alert">
            The report was not saved.{' '}
            {!paused ? error : `The simulation is paused. ${resumes ? 'Your text is still here.' : 'Ask a person who may run the simulation to start it, then send the report again.'}`}
          </p>
        )}
        <div className="row end">
          <button type="button" className="btn" disabled={sending} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={sending}>
            {sending ? 'Sending…' : resumes ? 'Resume and send' : 'Send report'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
