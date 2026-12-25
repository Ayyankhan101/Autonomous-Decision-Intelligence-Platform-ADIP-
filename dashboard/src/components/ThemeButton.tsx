import { Moon, Sun } from 'lucide-react';
import { setTheme, useTheme } from '../lib/theme';

/** Switches between light and dark. The browser remembers the choice. */
export function ThemeButton({ className = 'sh-tool' }: { className?: string }) {
  const next = useTheme() === 'dark' ? 'light' : 'dark';
  const Icon = next === 'light' ? Sun : Moon;
  return (
    <button type="button" className={className} aria-label={`Use ${next} mode`} title={`Use ${next} mode`} onClick={() => setTheme(next)}>
      <Icon size={17} aria-hidden />
      <span className="sh-text">{next === 'light' ? 'Light mode' : 'Dark mode'}</span>
    </button>
  );
}
