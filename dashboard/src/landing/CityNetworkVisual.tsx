import { useEffect, useRef, type CSSProperties } from 'react';
import { Ambulance, Flame, UserRoundCheck } from 'lucide-react';

const roads = [
  'M 20 827 C 260 760 448 731 560 623 S 826 579 961 500 S 1160 437 1220 418',
  'M 505 870 C 551 738 751 736 858 640 S 1045 580 1210 691',
  'M 1196 807 C 1094 772 935 655 808 617 S 516 560 405 483 S 183 441 36 423',
  'M 637 727 C 737 665 740 637 724 601 C 690 534 797 530 850 536',
];
const beacons = [
  { x: 54, y: 52, icon: Flame, label: 'Building fire', note: 'Critical', tone: '#ff586d' },
  { x: 79, y: 42, icon: UserRoundCheck, label: 'Human review', note: 'Pending', tone: '#ffc35c' },
  { x: 69, y: 75, icon: Ambulance, label: 'Ambulance', note: 'En route', tone: '#36e3fc' },
];

export function CityNetworkVisual({ compact = false }: { compact?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current!;
    let worker: Worker | undefined;
    let cancelled = false;
    async function fallback() {
      worker?.terminate();
      const { paintCity } = await import('./cityscape');
      if (!cancelled) paintCity(node);
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        if (!window.OffscreenCanvas || !window.Worker) {
          void fallback();
          return;
        }
        try {
          worker = new Worker(new URL('./city.worker.ts', import.meta.url), { type: 'module' });
        } catch {
          void fallback();
          return;
        }
        worker.onmessage = ({ data }: MessageEvent<ImageBitmap>) => {
          if (!cancelled) node.getContext('2d')?.drawImage(data, 0, 0);
          data.close();
          worker?.terminate();
        };
        worker.onerror = () => void fallback();
        worker.postMessage({ width: node.width, height: node.height });
      },
      { rootMargin: '240px' },
    );
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
      worker?.terminate();
    };
  }, []);
  return (
    <div className="jc-scene" aria-hidden="true">
      <canvas width={compact ? 1200 : 1800} height={compact ? 840 : 1260} ref={canvas} />
      <svg viewBox="0 0 1200 840" fill="none">
        {roads.map((d, i) => (
          <g key={d} strokeLinecap="round">
            <path d={d} stroke="#040c19" strokeWidth={i === 3 ? 8 : 16} />
            <path d={d} stroke="#34699d" strokeWidth={i === 3 ? 6 : 12} />
            <path d={d} stroke="#0c223f" strokeWidth={i === 3 ? 4 : 10} />
            {[-1, 1].map((dir) => (
              <g key={dir} transform={`translate(0 ${dir * (i === 3 ? 1.5 : 3)})`}>
                <path d={d} stroke={dir === 1 ? '#67cfff' : '#557aff'} strokeWidth="2" />
                <path
                  d={d}
                  className="jc-traffic"
                  stroke={dir === 1 ? '#cefaff' : '#ffd6aa'}
                  strokeWidth="2.5"
                  strokeDasharray="3 18 1 6 8 43 1 13 17 60"
                  style={{
                    animationDirection: dir === 1 ? 'reverse' : 'normal',
                    animationDuration: `${4 + i}s`,
                  }}
                />
              </g>
            ))}
          </g>
        ))}
        {!compact && (
          <>
            <path
              className="jc-response"
              d={roads[0]}
              stroke="#5ef2ff"
              strokeWidth="4"
              strokeDasharray="30 410"
            />
            <g className="jc-unit" style={{ offsetPath: `path("${roads[1]}")` }}>
              <rect x="-11" y="-5.5" width="22" height="11" rx="3" fill="#e0faff" stroke="#0a355c" />
              <path d="M-6 0H1 M-2.5 -3.5V3.5" stroke="#e43b5f" strokeWidth="2" />
              <path d="M6 -4V4" stroke="#24437c" strokeWidth="3" />
            </g>
            <path
              className="jc-scan"
              d="M200 642 Q690 332 1250 543"
              stroke="#60c9ff50"
              strokeWidth="1.5"
              strokeDasharray="2 6"
            />
          </>
        )}
      </svg>
      {!compact &&
        beacons.map(({ x, y, icon: Icon, label, note, tone }) => (
          <div
            key={label}
            className="jc-beacon"
            style={{ '--x': x + '%', '--y': y + '%', '--tone': tone } as CSSProperties}
          >
            <div>
              <Icon size={17} />
              <span>
                {label}
                <small>{note}</small>
              </span>
            </div>
            <i />
          </div>
        ))}
    </div>
  );
}
