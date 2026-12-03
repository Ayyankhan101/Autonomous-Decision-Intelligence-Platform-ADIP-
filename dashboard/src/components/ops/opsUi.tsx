/**
 * City Ops HUD primitives. All styling flows through opsTheme tokens so the
 * light/dark toggle flips every card at once.
 */
import type React from 'react';
import { useId } from 'react';
import type { LucideIcon } from 'lucide-react';
import { chipClasses, useCls, type Tone } from './opsTheme';
import { useOpsStore } from './opsStore';

export function OpsCard({
  className = '',
  children,
  testid,
}: {
  className?: string;
  children: React.ReactNode;
  testid?: string;
}) {
  const cls = useCls();
  return (
    <div
      data-testid={testid}
      className={`rounded-lg border ${cls.card} ${className}`}
    >
      {children}
    </div>
  );
}

export function Chip({
  tone = 'neutral',
  className = '',
  children,
  testid,
}: {
  tone?: Tone;
  className?: string;
  children: React.ReactNode;
  testid?: string;
}) {
  const themeName = useOpsStore((s) => s.themeName);
  return (
    <span data-testid={testid} className={`${chipClasses(themeName, tone)} ${className}`}>
      {children}
    </span>
  );
}

/** Zebra key/value row: mono value right-aligned. */
export function KVRow({ label, children }: { label: string; children: React.ReactNode }) {
  const cls = useCls();
  return (
    <div className={`flex items-center justify-between gap-3 px-3 py-1.5 text-[11px] ${cls.zebraOdd}`}>
      <span className={`${cls.subtext} font-mono uppercase tracking-wide shrink-0`}>{label}</span>
      <span className={`${cls.mono} text-right truncate`}>{children}</span>
    </div>
  );
}

export function IconBtn({
  icon: Icon,
  onClick,
  active = false,
  title,
  badge,
  testid,
}: {
  icon: LucideIcon;
  onClick?: () => void;
  active?: boolean;
  title?: string;
  badge?: string | number | null;
  testid?: string;
}) {
  const cls = useCls();
  return (
    <button
      data-testid={testid}
      onClick={onClick}
      title={title}
      className={`relative w-9 h-9 rounded-md border flex items-center justify-center transition-colors ${
        active ? cls.iconBtnActive : cls.iconBtn
      }`}
    >
      <Icon className="w-4 h-4" />
      {badge != null && badge !== '' && (
        <span
          data-testid={testid ? `${testid}-badge` : undefined}
          className="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-mono flex items-center justify-center"
        >
          {String(badge).slice(0, 3)}
        </span>
      )}
    </button>
  );
}

export function ProgressBar({
  value,
  testid,
}: {
  value: number | null | undefined;
  testid?: string;
}) {
  const cls = useCls();
  const id = useId();
  const v = value == null || Number.isNaN(value) ? null : Math.min(1, Math.max(0, value));
  return (
    <div
      data-testid={testid}
      className={`h-1.5 w-full rounded-full ${cls.bar} overflow-hidden`}
      role="progressbar"
      aria-valuenow={v == null ? undefined : Math.round(v * 100)}
      aria-labelledby={id}
    >
      <span id={id} className="sr-only">{v == null ? 'confidence unavailable' : 'confidence'}</span>
      {v != null && (
        <div
          className={`h-full ${cls.barFill} transition-all duration-300`}
          style={{ width: `${Math.round(v * 100)}%` }}
        />
      )}
    </div>
  );
}
