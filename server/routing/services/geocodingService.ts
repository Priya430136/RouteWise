import { InvalidLocationError, LocationNotFoundError } from '../errors.ts';
import type { GeocodingProvider } from '../providers/base.ts';
import type { LocationValidationResponse, ResolvedLocation } from '../types.ts';

const DEFAULT_GEOCODE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_CACHE_ENTRIES = 250;

interface CacheEntry {
  matches: ResolvedLocation[];
  expiresAt: number;
}

export class GeocodeCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly store = new Map<string, CacheEntry>();

  constructor(ttlMs = DEFAULT_GEOCODE_CACHE_TTL_MS, maxEntries = MAX_CACHE_ENTRIES) {
    this.ttlMs = Math.max(0, ttlMs);
    this.maxEntries = Math.max(1, maxEntries);
  }

  public get(key: string): ResolvedLocation[] | null {
    if (this.ttlMs <= 0) return null;
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.matches;
  }

  public set(key: string, matches: ResolvedLocation[]): void {
    if (this.ttlMs <= 0) return;
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      matches,
      expiresAt: Date.now() + this.ttlMs,
    });
  }
}

export class GeocodingService {
  private readonly provider: GeocodingProvider;
  private readonly cache: GeocodeCache;

  constructor(provider: GeocodingProvider, cache: GeocodeCache = new GeocodeCache()) {
    this.provider = provider;
    this.cache = cache;
  }

  public async validateLocation(query: string, limit = 5): Promise<LocationValidationResponse> {
    const cleaned = query.trim();
    if (cleaned.length < 2) {
      throw new InvalidLocationError(
        'Location query must contain at least 2 non-whitespace characters.',
      );
    }

    const clampedLimit = Math.max(1, Math.min(limit, 10));
    const cacheKey = `${this.provider.providerName}:${clampedLimit}:${cleaned.toLowerCase()}`;
    let matches = this.cache.get(cacheKey);
    if (!matches) {
      matches = await this.provider.geocode(cleaned, clampedLimit);
      if (matches.length > 0) {
        this.cache.set(cacheKey, matches);
      }
    }

    if (matches.length === 0) {
      throw new LocationNotFoundError(
        `No matching location was found for '${cleaned}'. Please provide a valid city, state, or address.`,
      );
    }

    return {
      valid: true,
      query: cleaned,
      provider: this.provider.providerName,
      primary_match: matches[0],
      suggestions: matches,
    };
  }

  public async resolveSingleLocation(query: string, fieldName: string): Promise<ResolvedLocation> {
    try {
      const result = await this.validateLocation(query, 1);
      return result.primary_match;
    } catch (error: unknown) {
      if (error instanceof LocationNotFoundError) {
        throw new LocationNotFoundError(
          `Could not resolve ${fieldName} location '${query.trim()}'.`,
          { [fieldName]: ['Location could not be found.'] },
        );
      }
      throw error;
    }
  }
}
