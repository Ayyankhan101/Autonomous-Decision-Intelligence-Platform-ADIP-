import { X } from 'lucide-react';
import { HELP_GENERAL, helpFor } from '../../lib/help';
import type { DashboardTab } from '../../lib/views';
import { ModalDialog } from './ModalDialog';
import './shell.css';

interface HelpDialogProps {
  open: boolean;
  tab: DashboardTab;
  onClose: () => void;
}

/** What the page answers, what to do on it, and what it cannot tell you. The text is in `lib/help.ts`. */
export function HelpDialog({ open, tab, onClose }: HelpDialogProps) {
  const help = helpFor(tab);
  return (
    <ModalDialog open={open} titleId="sh-help-title" onClose={onClose} className="sh-wide">
      <div className="sh-body">
        <header className="sh-head">
          <div>
            <h2 id="sh-help-title">Help: {help.name}</h2>
            <p className="soft">This page answers: {help.answers}</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close help" onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </header>
        <section aria-labelledby="sh-help-steps">
          <h3 id="sh-help-steps">What to do</h3>
          <ol className="sh-steps">
            {help.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>
        <section aria-labelledby="sh-help-limits">
          <h3 id="sh-help-limits">What this page cannot tell you</h3>
          <ul className="sh-list">
            {help.limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </section>
        <ul className="sh-general">
          {HELP_GENERAL.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </ModalDialog>
  );
}
