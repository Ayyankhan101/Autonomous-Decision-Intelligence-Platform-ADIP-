import { useState } from 'react';
import { Ambulance, CarFront, Check, FileText, Flame, Truck, UserRoundCheck, Waves } from 'lucide-react';
import { ZONE_GEO } from '../data/peshawarZones';

const scenarios = [
  {
    title: 'Competing emergencies',
    outcome: 'Prioritize the fire',
    status: 'Allocation example',
    incident: 'A building fire, a road accident and flooding compete for two available units.',
    evidence: 'Severe fire · Heavy traffic · Consistent reports',
    confidence: 91,
    advice: 'Send the fire engine to Central Core and the ambulance to the accident.',
    rule: 'The fire has corroborating evidence. No suitable unit remains for the flood, so that request escalates to an operator.',
    fleet: ['Fire engine → Fire', 'Ambulance → Accident', 'Flood response → Review'],
  },
  {
    title: 'Contradictory data',
    outcome: 'Hold for human review',
    status: 'Conflicting reports',
    incident:
      'One report describes a major collision. A second describes a minor obstruction at the same location.',
    evidence: 'Severity disputed · Conflicting descriptions',
    confidence: 43,
    advice: 'Consider an ambulance if the collision is confirmed.',
    rule: 'The reports disagree and confidence is low. An operator needs to reconcile the evidence before a unit is assigned.',
    fleet: ['Ambulance → On standby', 'No allocation'],
  },
  {
    title: 'Resource disruption',
    outcome: 'Consider a backup unit',
    status: 'Alternative allocation',
    incident: 'The local ambulance is unavailable when an accident is reported in the west.',
    evidence: 'High severity · Moderate traffic · Consistent reports',
    confidence: 84,
    advice: 'Request an ambulance for the accident.',
    rule: 'The unavailable unit is excluded. A second ambulance is available in Central Core. If no suitable unit remains, the case escalates for review.',
    fleet: ['Local ambulance → Unavailable', 'Central ambulance → Accident'],
  },
];

const pins = [
  { x: 292, y: 178, Icon: Flame, name: 'Fire', tone: '#ff6376' },
  { x: 119, y: 144, Icon: CarFront, name: 'Accident', tone: '#ffcc65' },
  { x: 464, y: 203, Icon: Waves, name: 'Flood', tone: '#71caff' },
  { x: 225, y: 275, Icon: Truck, name: 'Fire engine', tone: '#42dfcd' },
  { x: 254, y: 80, Icon: Ambulance, name: 'Ambulance', tone: '#42dfcd' },
  { x: 288, y: 187, Icon: Ambulance, name: 'Backup', tone: '#42dfcd' },
];

export function ZoneMap({ scenario = 0, mini = false }: { scenario?: number; mini?: boolean }) {
  const visible = [
    [0, 1, 2, 3, 4],
    [1, 4],
    [1, 5],
  ][scenario];
  return (
    <svg className="jc-map" viewBox="0 0 580 350" aria-hidden="true">
      <defs>
        <pattern
          id={mini ? 'jc-small' : 'jc-grid'}
          width="31"
          height="21"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-21)"
        >
          <path d="M0 0H31V21H0Z M8 0V21M20 0V21M0 13H31" fill="none" stroke="#4471a9" strokeWidth=".7" />
        </pattern>
      </defs>
      {ZONE_GEO.map(({ id, polygon }) => (
        <polygon
          key={id}
          points={polygon.map(([lat, lon]) => `${(lon - 71.43) * 2100},${(34.06 - lat) * 3380}`).join(' ')}
          fill={`url(#${mini ? 'jc-small' : 'jc-grid'})`}
          stroke="#5189bd"
          strokeWidth="1.5"
        />
      ))}
      <g fill="none" stroke="#4189c4" strokeWidth="2">
        <path d="M35 172 119 144 217 162 292 178 365 152 472 155 534 182M106 85 119 144 169 204 225 275 281 304M330 28 254 80 217 162 232 242 307 277M444 110 394 205 464 203 519 149" />
        <path d="M58 109 138 89 207 113 254 80 354 90 384 135 367 190 288 246 225 275M157 216 246 207 292 178 288 246 350 282" />
        {scenario !== 1 && (
          <path
            className="jc-traffic"
            stroke="#59f8eb"
            strokeWidth="3"
            strokeDasharray="7 6"
            d={
              scenario === 0 ? 'M254 80 217 162 119 144 M225 275 288 246 292 178' : 'M288 187 217 162 119 144'
            }
          />
        )}
      </g>
      {pins.map(
        ({ x, y, Icon, name, tone }, index) =>
          visible.includes(index) && (
            <g key={name} transform={`translate(${x},${y})`}>
              <circle r="29" fill={tone} opacity=".16" />
              <circle r="18" fill="#0b1424" stroke={tone} strokeWidth="2" />
              <Icon x="-10" y="-10" size={20} color={tone} />
              {!mini && (
                <text
                  y="-28"
                  textAnchor="middle"
                  fill="var(--color-bright)"
                  stroke="var(--sign-halo)"
                  strokeWidth="5"
                  paintOrder="stroke"
                  fontSize="16"
                  fontWeight="700"
                >
                  {name}
                </text>
              )}
            </g>
          ),
      )}
    </svg>
  );
}

export function DecisionLab() {
  const [index, setIndex] = useState(0);
  const example = scenarios[index];
  return (
    <section className="jc-section jc-lab" id="intelligence">
      <div className="jc-wrap">
        <div className="jc-kicker">Decision Intelligence Lab</div>
        <h2>
          One city. Competing emergencies.
          <br />
          <em>Limited resources.</em>
        </h2>
        <p>
          Choose an illustrative scenario. All values and recommendations are examples, not live model output.
        </p>
        <div className="jc-switch" role="group" aria-label="Select a scenario">
          {scenarios.map(({ title }, i) => (
            <button type="button" key={title} aria-pressed={index === i} onClick={() => setIndex(i)}>
              <span>0{i + 1}</span>
              {title}
            </button>
          ))}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <div className="jc-experiment" key={index}>
            <div className="jc-districts">
              <div className="jc-meta">Peshawar · Scenario 0{index + 1}</div>
              <ZoneMap scenario={index} />
              <div className="jc-fleet">
                {example.fleet.map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </div>
            </div>
            <article>
              <div className="jc-meta">
                {index === 1 ? <UserRoundCheck size={17} /> : <Check size={17} />}
                {example.status}
              </div>
              <h3>{example.outcome}</h3>
              <p>{example.incident}</p>
              <dl>
                <dt>
                  Model signals <span>Confidence {example.confidence}%</span>
                </dt>
                <dd>
                  <meter aria-label="Illustrative confidence" value={example.confidence} min={0} max={100} />
                  {example.evidence}
                </dd>
                <dt>LAYA advisory</dt>
                <dd>{example.advice}</dd>
                <dt>Policy decision</dt>
                <dd>{example.rule}</dd>
              </dl>
              <div className="jc-note">
                <FileText size={16} />
                Example only · No audit entry written
              </div>
            </article>
          </div>
        </div>
      </div>
    </section>
  );
}
