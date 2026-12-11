import { describe, expect, it } from 'vitest';
import { DEMO_SCENARIOS } from '../data/demoScenarios';
import { projectAnalysisToForecastHour } from '../utils/forecastProjection';

describe('Explicitly labelled Demo Mode deterministic fixtures', () => {
  it('builds a valid 3-route crosswind & snow storm demo that dynamically updates across the 0–48h slider', () => {
    const storm = DEMO_SCENARIOS.find((s) => s.id === 'rocky_mountain_storm')!;
    const initial = storm.build();

    expect(initial.provider).toBe('demo-fixture');
    expect(initial.routes).toHaveLength(3);
    expect(initial.corridor_heatmap.timestamps).toHaveLength(49);
    // At hour 0, I-80 hits 49 mph crosswinds with 42,000 lb -> No Travel, so US-40 wins
    expect(initial.recommendation.all_routes_unsafe).toBe(false);
    expect(initial.recommendation.recommended_route_id).toBe('demo-us40');

    const i80Initial = initial.routes.find((r) => r.route_id === 'demo-i80')!;
    expect(i80Initial.is_safe_to_travel).toBe(false);
    expect(i80Initial.safety_status).toBe('unsafe_no_travel');

    // At +18h snapshot, Wyoming winds clear while US-40 gets snow -> fastest I-80 W becomes recommended!
    const shifted = projectAnalysisToForecastHour(initial, 18, 'corridor_snapshot');
    expect(shifted.recommendation.recommended_route_id).toBe('demo-i80');
    expect(shifted.routes[0].is_safe_to_travel).toBe(true);
  });

  it('builds an all-routes-unsafe blizzard demo at +0h that recovers to a safe window at +16h', () => {
    const blizzard = DEMO_SCENARIOS.find((s) => s.id === 'plains_blizzard_all_unsafe')!;
    const initial = blizzard.build();

    expect(initial.routes).toHaveLength(3);
    expect(initial.recommendation.all_routes_unsafe).toBe(true);
    expect(initial.recommendation.recommended_route_id).toBeNull();
    expect(initial.recommendation.safety_advisory).toContain('No safe route available');

    const cleared = projectAnalysisToForecastHour(initial, 16, 'corridor_snapshot');
    expect(cleared.recommendation.all_routes_unsafe).toBe(false);
    expect(cleared.recommendation.recommended_route_id).toBe('blizzard-i80');
  });
});
