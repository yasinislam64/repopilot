const HOUR_MS = 60 * 60 * 1000;
const MAX_TRACKED_CLIENTS = 10_000;

export interface LimitOptions {
  /** Requests one client may make per hour. */
  perClientPerHour: number;
  /** Requests everyone together may make per UTC day. */
  perDay: number;
  now?: () => number;
}

/** In-memory request limits: a sliding hourly window per client plus a shared daily cap. */
export class RequestLimiter {
  private clients = new Map<string, number[]>();
  private day = '';
  private usedToday = 0;
  private now: () => number;

  constructor(private opts: LimitOptions) {
    this.now = opts.now ?? Date.now;
  }

  /** Count one request. Returns a message to show the user when a limit is hit, otherwise null. */
  take(client: string): string | null {
    const now = this.now();
    const today = new Date(now).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.usedToday = 0;
    }

    const recent = (this.clients.get(client) ?? []).filter((t) => now - t < HOUR_MS);
    if (recent.length >= this.opts.perClientPerHour) {
      return `This demo allows ${this.opts.perClientPerHour} of these per hour. Please try again later.`;
    }
    if (this.usedToday >= this.opts.perDay) {
      return 'This demo has reached its limit for today. Please come back tomorrow, or run RepoPilot locally.';
    }

    if (!this.clients.has(client) && this.clients.size >= MAX_TRACKED_CLIENTS) {
      this.clients.delete(this.clients.keys().next().value as string);
    }
    this.clients.set(client, [...recent, now]);
    this.usedToday++;
    return null;
  }
}
