import type { DashboardMode } from '../types/dashboard';

interface ExperienceModeSwitchProps {
  mode: DashboardMode;
  onChange: (mode: DashboardMode) => void;
}

export function ExperienceModeSwitch({ mode, onChange }: ExperienceModeSwitchProps) {
  return (
    <div className="experience-mode-switch" role="group" aria-label="Experience mode" data-testid="experience-mode-switch">
      <button type="button" aria-pressed={mode === 'presenter'} onClick={() => onChange('presenter')} data-testid="mode-presenter">
        Presenter
      </button>
      <button type="button" aria-pressed={mode === 'operations'} onClick={() => onChange('operations')} data-testid="mode-operations">
        Operations
      </button>
    </div>
  );
}
