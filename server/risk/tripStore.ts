import crypto from 'node:crypto';

export interface PersistedTripRecord {
  id: string;
  saved_at: string;
  request: {
    origin: string;
    destination: string;
    departure_time: string;
    load_weight_lbs: number;
    checkpoint_interval_miles: 10 | 25 | 50;
  };
  response: Record<string, unknown>;
}

const DEFAULT_MAX_TRIPS = 25;

export class TripHistoryStore {
  private readonly maxEntries: number;
  private readonly records: PersistedTripRecord[] = [];

  constructor(maxEntries = DEFAULT_MAX_TRIPS) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  public save(
    request: PersistedTripRecord['request'],
    response: Record<string, unknown>,
  ): PersistedTripRecord {
    const id = crypto.randomUUID();
    const record: PersistedTripRecord = {
      id,
      saved_at: new Date().toISOString(),
      request,
      response: { ...response, trip_id: id },
    };
    this.records.unshift(record);
    if (this.records.length > this.maxEntries) {
      this.records.length = this.maxEntries;
    }
    return record;
  }

  public list(limit = 20): PersistedTripRecord[] {
    const clamped = Math.max(1, Math.min(limit, 50));
    return this.records.slice(0, clamped);
  }

  public get(id: string): PersistedTripRecord | null {
    return this.records.find((item) => item.id === id) ?? null;
  }

  public delete(id: string): boolean {
    const idx = this.records.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    this.records.splice(idx, 1);
    return true;
  }

  public clear(): number {
    const count = this.records.length;
    this.records.length = 0;
    return count;
  }
}
