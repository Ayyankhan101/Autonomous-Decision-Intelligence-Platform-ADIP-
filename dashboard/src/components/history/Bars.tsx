import { useId, useState, type ReactNode } from 'react';
import type { ChartRow } from '../../lib/historyCharts';

const share = (value: number, max: number) => `${Math.max(0.6, (value / max) * 100)}%`;

/**
 * Horizontal bars. One colour for size, a word before each bar, one number at its tip. Hover and keyboard
 * focus add the details, and "Show as table" gives the same values without either. A row without a sample
 * has no bar and no zero, only its words.
 */
export function Bars({ title, unit, nText, rows, note }: { title: string; unit: string; nText: string; rows: ChartRow[]; note?: ReactNode }) {
  const [table, setTable] = useState(false);
  const id = useId();
  const max = Math.max(0, ...rows.map((row) => Math.max(row.value ?? 0, row.track ?? 0)));
  return (
    <figure className="hx-chart" aria-labelledby={id + 'h'}>
      <figcaption>
        <div>
          <h3 id={id + 'h'}>{title}</h3>
          <p>
            {unit}. {nText}
          </p>
        </div>
        <label className="check">
          <input type="checkbox" checked={table} onChange={(event) => setTable(event.target.checked)} />
          Show as table
        </label>
      </figcaption>
      {table ? (
        <div className="scroll-x" tabIndex={0} role="region" aria-label={`${title}, as a table`}>
          <table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Value</th>
                <th scope="col">n</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.label}</th>
                  <td>{row.text}</td>
                  <td>{row.n ?? ''}</td>
                  <td>{row.tip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="hx-bars">
          {rows.map((row, index) => {
            const tip = `${id}t${index}`;
            return (
              <li key={row.key} className={(row.whole ? 'whole ' : '') + (row.value == null ? 'none' : '')} tabIndex={0} aria-describedby={tip}>
                <span className="hx-name">
                  {row.label}
                  {row.sub && <small>{row.sub}</small>}
                </span>
                {row.value != null && (
                  <span className="hx-track" aria-hidden>
                    {row.track != null && max > 0 && <i className="back" style={{ width: share(row.track, max) }} />}
                    {row.value > 0 && max > 0 && <i className={row.tone ?? 'one'} style={{ width: share(row.value, max) }} />}
                  </span>
                )}
                <b>{row.text}</b>
                <span role="tooltip" id={tip} className="hx-tip">
                  {row.tip}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {note && <p className="soft">{note}</p>}
    </figure>
  );
}
