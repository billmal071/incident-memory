import type { ChangeQuery } from './ports.ts';
import type { ChangeRecord, SuspectChange } from './types.ts';

export interface ChangeIncident {
  service: string;
  startedAt: string;
}

export interface ChangeOptions {
  windowMinutes?: number;
  limit?: number;
}

export const DEFAULT_CHANGE_WINDOW_MINUTES = 240;
const MINUTE_MS = 60_000;

export function changeWindow(incident: ChangeIncident, windowMinutes = DEFAULT_CHANGE_WINDOW_MINUTES): ChangeQuery {
  const to = Date.parse(incident.startedAt);
  return {
    service: incident.service,
    from: new Date(to - windowMinutes * MINUTE_MS).toISOString(),
    to: new Date(to).toISOString(),
  };
}

export function findSuspectChanges(incident: ChangeIncident, changes: ChangeRecord[], options: ChangeOptions = {}): SuspectChange[] {
  const windowMinutes = options.windowMinutes ?? DEFAULT_CHANGE_WINDOW_MINUTES;
  const start = Date.parse(incident.startedAt);

  return changes
    .filter((c) => c.service === incident.service)
    .map((c) => ({ change: c, minutesBefore: Math.round((start - Date.parse(c.at)) / MINUTE_MS) }))
    .filter(({ minutesBefore }) => minutesBefore >= 0 && minutesBefore <= windowMinutes)
    .sort((a, b) => a.minutesBefore - b.minutesBefore || a.change.id.localeCompare(b.change.id))
    .slice(0, options.limit ?? 3)
    .map(({ change, minutesBefore }) => ({
      id: change.id,
      title: change.title,
      minutesBefore,
      why: `${change.type} to ${change.service} ${minutesBefore} min before the incident started`,
    }));
}
