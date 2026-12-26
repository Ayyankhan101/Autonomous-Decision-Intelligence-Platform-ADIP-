/**
 * Times in the API are simulation times, so "ago" is measured from the simulation clock. That clock
 * can stand still, so a recent time is written out: "just now" would stay on screen for hours.
 */
export function ago(iso: string, clock?: string | null): string {
  const seconds = clock ? Math.round((Date.parse(clock) - Date.parse(iso)) / 1000) : NaN;
  if (!Number.isFinite(seconds) || seconds < 60) return `at ${clockTime(iso)}`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86_400)} d ago`;
}

export const clockTime = (iso: string) => `${iso.slice(11, 19)} UTC`;

export function duration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${whole} s`;
  return whole % 60 ? `${Math.floor(whole / 60)} min ${whole % 60} s` : `${whole / 60} min`;
}

export const distance = (metres: number) =>
  metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;

/** What is left of a simulated trip: simulated seconds at the steady speed of the simulation, without traffic. */
export const tripLeft = (metres: number | null | undefined, seconds: number | null | undefined) =>
  metres == null || seconds == null ? '' : `about ${duration(seconds)}, ${distance(metres)} left`;
