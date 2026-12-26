import type { ReactNode } from 'react';
import { ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleDot, CircleHelp, CircleMinus, CirclePause, TriangleAlert } from 'lucide-react';
import { STAGE_STATUS_LABEL, sharedTimes, type Stage, type StageStatus } from '../lib/stages';
import { clockTime } from '../lib/time';

const ICON: Record<StageStatus, typeof CircleDot> = {
  done: CircleCheck,
  now: CircleDot,
  attention: CircleAlert,
  wait: CircleDashed,
  stopped: CirclePause,
  skip: CircleMinus,
  none: CircleHelp,
};

/** The steps of the seven stages from a report to its outcome. A step with evidence or a warning can be opened. */
export function DecisionStages({ stages }: { stages: Stage[] }) {
  return (
    <>
      <ol className="stages">
        {stages.map((stage) => {
          const Icon = ICON[stage.status];
          const more = stage.facts.length + stage.warnings.length > 0;
          const head: ReactNode = (
            <>
              <span className="stage-main">
                <span className="stage-h">
                  <b>
                    {stage.code} {stage.label}
                  </b>
                  <em>{STAGE_STATUS_LABEL[stage.status]}</em>
                </span>
                <span>{stage.text}</span>
                {stage.warnings.length > 0 && (
                  <span className="stage-warn">
                    <TriangleAlert size={13} aria-hidden /> {stage.warnings.length === 1 ? '1 warning' : `${stage.warnings.length} warnings`}
                  </span>
                )}
              </span>
              {stage.time && <time dateTime={stage.time}>{clockTime(stage.time)}</time>}
            </>
          );
          return (
            <li key={stage.key} className={'s-' + stage.status}>
              <Icon size={17} aria-hidden />
              {more ? (
                <details>
                  <summary>
                    {head}
                    <ChevronRight size={14} aria-hidden />
                  </summary>
                  <ul>
                    {/* Two checks can fail with the same words, so the text alone is no key. */}
                    {stage.warnings.map((line, index) => (
                      <li key={index}>
                        <b>Warning:</b> {line}
                      </li>
                    ))}
                    {stage.facts.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                </details>
              ) : (
                <div className="stage-row">{head}</div>
              )}
            </li>
          );
        })}
      </ol>
      {sharedTimes(stages).map((line) => (
        <p key={line} className="soft">
          {line}
        </p>
      ))}
    </>
  );
}
