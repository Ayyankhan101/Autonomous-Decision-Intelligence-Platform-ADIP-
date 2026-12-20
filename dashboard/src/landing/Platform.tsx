import { useState } from 'react';
import {
  Ambulance,
  ArrowRight,
  BrainCircuit,
  Check,
  CircleDot,
  ClipboardList,
  FileCheck2,
  GitBranch,
  ListChecks,
  ScanLine,
  Truck,
  UserRoundCheck,
  Waves,
} from 'lucide-react';
import { ZoneMap } from './DecisionLab';

function EvidenceGraph() {
  return (
    <div className="jc-graph">
      <svg viewBox="0 0 420 140" preserveAspectRatio="none" fill="none">
        <path
          d="M65 23 C162 23 105 70 189 70 M65 117 C162 117 105 70 189 70 M65 70 H370"
          stroke="#45dbff"
          strokeDasharray="4 5"
          className="jc-traffic"
        />
      </svg>
      <div>
        <span>Severity</span>
        <span>Traffic</span>
        <span>Anomaly</span>
      </div>
      <div>
        <BrainCircuit size={22} />
        Validate
      </div>
      <div>
        <ListChecks size={22} />
        Policy
      </div>
    </div>
  );
}

function Monitoring() {
  return <ZoneMap mini />;
}

function Fleet() {
  return (
    <div className="jc-pool">
      {(
        [
          [Ambulance, 'Ambulance', 3],
          [Truck, 'Fire engine', 1],
          [Waves, 'Flood unit', 2],
        ] as const
      ).map(([Icon, label, count]) => {
        return (
          <div key={label}>
            <Icon size={17} />
            {label}
            <span>
              {[0, 1, 2, 3].map((i) => (
                <i key={i} data-free={i < count} />
              ))}
            </span>
          </div>
        );
      })}
      <small>Example · Teal units are available</small>
    </div>
  );
}

function Comparison() {
  return (
    <div className="jc-compare">
      <span>
        <Ambulance />
        Local unit<small>Available</small>
      </span>
      <ArrowRight />
      <span>
        <GitBranch />
        Unit removed<small>Reassess</small>
      </span>
    </div>
  );
}

function Record() {
  return (
    <div className="jc-record">
      <div>
        <FileCheck2 size={17} /> Example record
      </div>
      <div>
        Reason<span>Conflicting reports</span>
      </div>
      <div>
        Confidence<span>Low</span>
      </div>
      <div>
        Review<span>Required</span>
      </div>
      <div>
        Integrity<span>Chain check</span>
      </div>
    </div>
  );
}

const capabilities = [
  [
    'AI Decision Intelligence',
    'Trace how model predictions and LAYA advice inform a policy decision.',
    EvidenceGraph,
  ],
  [
    'Smart City Monitoring',
    'Locate incidents, traffic and response units across five Peshawar zones.',
    Monitoring,
  ],
  [
    'Emergency Resource Coordination',
    'See which units are free and why a particular unit was selected.',
    Fleet,
  ],
  ['What-If Simulation', 'Remove a unit in a separate scenario and compare the response.', Comparison],
  [
    'Transparent AI Auditing',
    'Inspect recorded reasons and overrides, then verify the SHA-256 hash chain.',
    Record,
  ],
] as const;

export function Capabilities() {
  return (
    <section className="jc-section jc-wrap" id="platform">
      <div className="jc-kicker">The platform</div>
      <h2>From city signals to decisions.</h2>
      <div className="jc-bento">
        {capabilities.map(([title, copy, Visual]) => (
          <article key={title} className="jc-reveal">
            <div className="jc-sample" aria-hidden="true">
              <Visual />
            </div>
            <h3>{title}</h3>
            <p>{copy}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

const stages = [
  {
    title: 'Incident detection',
    icon: CircleDot,
    detail: 'Validate incoming reports and group related observations into an incident.',
  },
  {
    title: 'Data science models',
    icon: ScanLine,
    detail: 'Estimate severity and traffic impact. Flag unusual patterns or poor input quality.',
  },
  {
    title: 'LAYA advisory',
    icon: BrainCircuit,
    detail:
      'LAYA suggests a priority and response. The system validates the model output and its confidence.',
  },
  {
    title: 'Policy evaluation',
    icon: ListChecks,
    detail: 'Explicit rules check evidence, independent signals and confidence before allocation.',
  },
  {
    title: 'Resource allocation',
    icon: Truck,
    detail: 'Compare suitable units and their availability. Escalate if no unit can be assigned.',
  },
  {
    title: 'Human review',
    icon: UserRoundCheck,
    detail:
      'Hold uncertain cases for an operator. The operator can review the evidence and record an override.',
  },
  {
    title: 'Decision recording',
    icon: ClipboardList,
    detail: 'Log the outcome, reasons and allocation. Later overrides leave their own audit entries.',
  },
];

export function Architecture() {
  const [active, setActive] = useState(3);
  function node(i: number) {
    const { icon: Icon, title } = stages[i];
    return (
      <button key={title} type="button" aria-pressed={active === i} onClick={() => setActive(i)}>
        <Icon size={22} />
        {title}
      </button>
    );
  }
  return (
    <section className="jc-section jc-wrap" id="technology">
      <div className="jc-kicker">Technology</div>
      <h2>How a decision takes shape.</h2>
      <p>Select a stage to follow one possible path through the system.</p>
      <div className="jc-flow jc-reveal" role="group" aria-label="Decision stages">
        {[0, 1, 2, 3].map(node)}
        <div className="jc-fork">
          {node(4)}
          <span>or</span>
          {node(5)}
        </div>
        {node(6)}
      </div>
      <div className="jc-detail" aria-live="polite">
        <strong>{stages[active].title}</strong>
        <span>{stages[active].detail}</span>
      </div>
      <p className="jc-note">
        Invalid input can be rejected earlier. Policy can also proceed without LAYA when the advisory is
        unavailable.
      </p>
    </section>
  );
}

export function Responsibility() {
  return (
    <section className="jc-section jc-ethics" id="about">
      <div className="jc-wrap">
        <div>
          <div className="jc-kicker">Professional Practices · Research</div>
          <h2>
            Not just intelligent.
            <br />
            <em>Responsible by design.</em>
          </h2>
          <p>
            JevCity is a simulated command centre for studying how emergency decisions change when reports
            conflict or resources run short.
          </p>
          <p>
            Test alternatives in a separate scenario. Compare who receives a unit, which constraints mattered
            and where a person needed to intervene.
          </p>
        </div>
        <div className="jc-trace jc-reveal">
          <div className="jc-meta">Example decision trace</div>
          {[
            ['Evidence received', 'Two accounts of the same crash disagree.'],
            ['Policy hold', 'Low confidence prevents automatic allocation.'],
            ['Operator review', 'A reviewer can examine the reports and explain an override.'],
            [
              'Audit trail',
              'Verify the chain to check record integrity. Fairness needs separate evaluation.',
            ],
          ].map(([label, copy], i) => (
            <div key={label}>
              <span>{i === 3 ? <Check size={18} /> : i + 1}</span>
              <div>
                <strong>{label}</strong>
                <p>{copy}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
