const MINUTE_MS = 60_000;

export const DAY_MINUTES = 1440;

export function minutesAgo(now: string, minutes: number): string {
  return new Date(Date.parse(now) - minutes * MINUTE_MS).toISOString();
}
