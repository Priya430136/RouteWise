/**
 * Standalone Route Comparison & Recommendation Engine (independent of HTTP / Express / Django views).
 *
 * Deterministic lexicographic ranking priority (Spotter specification):
 * 0. Safety gate: No `No Travel` checkpoints/miles (`hasNoTravel === false` strictly preferred;
 *    when all routes contain No Travel conditions, fewest No Travel miles is ranked first for
 *    visibility while flagging `all_routes_unsafe = true` and recommending NO route).
 * 1. Fewest Severe-risk miles (weighted by checkpoint segment distance)
 * 2. Fewest High-risk miles (weighted by checkpoint segment distance)
 * 3. Lowest distance-weighted average risk score
 * 4. Shortest travel time (duration_seconds)
 */

import { RISK_SCORES, type CheckpointRiskAssessment, type RiskLevel } from './types.ts';

export type SafetyStatus = 'safe' | 'moderate_caution' | 'high_caution' | 'unsafe_no_travel';

export interface EvaluatedCheckpointSegment {
  checkpoint_index: number;
  mile_marker: number;
  segment_miles: number;
  assessment: CheckpointRiskAssessment;
}

export interface RouteComparisonInput {
  route_id: string;
  summary: string;
  total_distance_miles: number;
  duration_seconds: number;
  checkpoints: EvaluatedCheckpointSegment[];
}

export interface RouteDeltaVsRecommended {
  baseline_route_id: string;
  is_baseline: boolean;
  no_travel_miles_delta: number;
  severe_miles_delta: number;
  high_miles_delta: number;
  average_risk_delta: number | null;
  duration_seconds_delta: number;
  duration_minutes_delta: number;
  distance_miles_delta: number;
  risky_checkpoints_delta: number;
  summary: string;
}

export interface RouteComparisonMetrics {
  route_id: string;
  summary: string;
  rank: number;
  is_recommended: boolean;
  is_safe_to_travel: boolean;
  safety_status: SafetyStatus;
  total_distance_miles: number;
  duration_seconds: number;
  duration_minutes: number;
  low_risk_miles: number;
  moderate_risk_miles: number;
  high_risk_miles: number;
  severe_risk_miles: number;
  no_travel_miles: number;
  average_risk_score: number | null;
  highest_risk: RiskLevel | null;
  checkpoint_count: number;
  evaluated_checkpoint_count: number;
  risky_checkpoint_count: number;
  no_travel_checkpoint_count: number;
  counts_by_risk: Record<RiskLevel, number>;
  miles_by_risk: Record<RiskLevel, number>;
  comparison_note: string;
  comparison_vs_recommended: RouteDeltaVsRecommended;
}

export interface RouteComparisonResult {
  recommended_route_id: string | null;
  all_routes_unsafe: boolean;
  deciding_factor: string;
  recommendation_reason: string;
  safety_advisory: string | null;
  priority_order: string[];
  routes: RouteComparisonMetrics[];
}

interface AggregatedRoute {
  route_id: string;
  summary: string;
  total_distance_miles: number;
  duration_seconds: number;
  low_risk_miles: number;
  moderate_risk_miles: number;
  high_risk_miles: number;
  severe_risk_miles: number;
  no_travel_miles: number;
  average_risk_score: number | null;
  highest_risk: RiskLevel | null;
  checkpoint_count: number;
  evaluated_checkpoint_count: number;
  risky_checkpoint_count: number;
  no_travel_checkpoint_count: number;
  counts_by_risk: Record<RiskLevel, number>;
  miles_by_risk: Record<RiskLevel, number>;
  safety_status: SafetyStatus;
  has_no_travel: boolean;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function formatDurationDiff(deltaSeconds: number): string {
  const absMins = Math.round(Math.abs(deltaSeconds) / 60);
  if (absMins === 0) {
    return 'same travel time';
  }
  const direction = deltaSeconds > 0 ? 'longer' : 'faster';
  if (absMins >= 60) {
    const hours = Math.floor(absMins / 60);
    const mins = absMins % 60;
    return mins > 0 ? `${hours}h ${mins}m ${direction}` : `${hours}h ${direction}`;
  }
  return `${absMins} min ${direction}`;
}

function getSortTuple(route: AggregatedRoute): [number, number, number, number, number, number] {
  const avg = route.average_risk_score !== null ? route.average_risk_score : 5.5;
  return [
    route.has_no_travel ? 1 : 0,
    roundTo(route.no_travel_miles, 2),
    roundTo(route.severe_risk_miles, 2),
    roundTo(route.high_risk_miles, 2),
    roundTo(avg, 4),
    roundTo(route.duration_seconds, 1),
  ];
}

function compareAggregated(a: AggregatedRoute, b: AggregatedRoute): number {
  const ka = getSortTuple(a);
  const kb = getSortTuple(b);
  for (let i = 0; i < ka.length; i += 1) {
    if (ka[i] !== kb[i]) {
      return ka[i] - kb[i];
    }
  }
  return 0;
}

export class RouteComparisonService {
  public static readonly PRIORITY_ORDER: readonly string[] = [
    'No Travel safety gate (unsafe routes never preferred over safe routes)',
    '1. Fewest Severe-risk miles',
    '2. Fewest High-risk miles',
    '3. Lowest distance-weighted average risk score',
    '4. Shortest travel time',
  ];

  public compareRoutes(routeInputs: RouteComparisonInput[]): RouteComparisonResult {
    if (routeInputs.length === 0) {
      return {
        recommended_route_id: null,
        all_routes_unsafe: false,
        deciding_factor: 'none',
        recommendation_reason: 'No routes were available to compare.',
        safety_advisory: null,
        priority_order: [...RouteComparisonService.PRIORITY_ORDER],
        routes: [],
      };
    }

    const aggregated = routeInputs.map((item) => this.aggregateRoute(item));
    const ordered = [...aggregated].sort(compareAggregated);

    const allUnsafe = ordered.every((r) => r.has_no_travel);
    const baseline = ordered[0];

    let safetyAdvisory: string | null = null;
    let decidingFactor: string;
    let recommendationReason: string;

    if (allUnsafe) {
      safetyAdvisory =
        'No safe route available: all route options encounter No Travel weather conditions for this load weight and departure time. Delay departure or choose an alternate time window.';
      decidingFactor = 'all_routes_no_travel';
      recommendationReason = `No safe route is available. All ${ordered.length} routes contain No Travel conditions; ${baseline.summary} has the least No Travel exposure (${baseline.no_travel_miles.toFixed(1)} mi), but travel is not recommended.`;
    } else if (ordered.length === 1) {
      decidingFactor = 'single_route';
      recommendationReason = `${baseline.summary} is the only drivable route available and is safe to travel (${baseline.severe_risk_miles.toFixed(1)} Severe mi, ${baseline.high_risk_miles.toFixed(1)} High mi).`;
    } else {
      const explanation = this.explainWinner(baseline, ordered[1]);
      decidingFactor = explanation.decidingFactor;
      recommendationReason = explanation.reason;
    }

    const rankedMetrics: RouteComparisonMetrics[] = ordered.map((item, idx) => {
      const rank = idx + 1;
      const isRecommended = rank === 1 && !allUnsafe;
      const delta = this.buildDelta(baseline, item, idx === 0);

      let note: string;
      if (item.has_no_travel) {
        const cpWord = item.no_travel_checkpoint_count === 1 ? 'checkpoint' : 'checkpoints';
        note = `Unsafe (No Travel): ${item.no_travel_checkpoint_count} No Travel ${cpWord} covering ${item.no_travel_miles.toFixed(1)} mi.`;
      } else if (isRecommended) {
        note = recommendationReason;
      } else {
        note = delta.summary;
      }

      return {
        route_id: item.route_id,
        summary: item.summary,
        rank,
        is_recommended: isRecommended,
        is_safe_to_travel: !item.has_no_travel,
        safety_status: item.safety_status,
        total_distance_miles: roundTo(item.total_distance_miles, 2),
        duration_seconds: roundTo(item.duration_seconds, 1),
        duration_minutes: roundTo(item.duration_seconds / 60, 1),
        low_risk_miles: roundTo(item.low_risk_miles, 2),
        moderate_risk_miles: roundTo(item.moderate_risk_miles, 2),
        high_risk_miles: roundTo(item.high_risk_miles, 2),
        severe_risk_miles: roundTo(item.severe_risk_miles, 2),
        no_travel_miles: roundTo(item.no_travel_miles, 2),
        average_risk_score:
          item.average_risk_score !== null ? roundTo(item.average_risk_score, 3) : null,
        highest_risk: item.highest_risk,
        checkpoint_count: item.checkpoint_count,
        evaluated_checkpoint_count: item.evaluated_checkpoint_count,
        risky_checkpoint_count: item.risky_checkpoint_count,
        no_travel_checkpoint_count: item.no_travel_checkpoint_count,
        counts_by_risk: item.counts_by_risk,
        miles_by_risk: item.miles_by_risk,
        comparison_note: note,
        comparison_vs_recommended: delta,
      };
    });

    return {
      recommended_route_id: allUnsafe ? null : baseline.route_id,
      all_routes_unsafe: allUnsafe,
      deciding_factor: decidingFactor,
      recommendation_reason: recommendationReason,
      safety_advisory: safetyAdvisory,
      priority_order: [...RouteComparisonService.PRIORITY_ORDER],
      routes: rankedMetrics,
    };
  }

  private aggregateRoute(route: RouteComparisonInput): AggregatedRoute {
    const milesByRisk: Record<RiskLevel, number> = {
      low: 0,
      moderate: 0,
      high: 0,
      severe: 0,
      no_travel: 0,
    };
    const countsByRisk: Record<RiskLevel, number> = {
      low: 0,
      moderate: 0,
      high: 0,
      severe: 0,
      no_travel: 0,
    };

    let weightedScoreSum = 0;
    let weightedMilesSum = 0;
    let simpleScoreSum = 0;
    let evaluatedCount = 0;
    let riskyCount = 0;
    let noTravelCount = 0;
    let highestRisk: RiskLevel | null = null;

    for (const seg of route.checkpoints) {
      const overall = seg.assessment.overall_risk;
      const score = seg.assessment.risk_score;
      if (overall === null || score === null) {
        continue;
      }

      evaluatedCount += 1;
      const segMiles = Math.max(0, seg.segment_miles);
      countsByRisk[overall] += 1;
      milesByRisk[overall] += segMiles;
      simpleScoreSum += score;

      if (segMiles > 0) {
        weightedScoreSum += score * segMiles;
        weightedMilesSum += segMiles;
      }

      if (overall === 'high' || overall === 'severe' || overall === 'no_travel') {
        riskyCount += 1;
      }
      if (overall === 'no_travel' || seg.assessment.is_no_travel) {
        noTravelCount += 1;
      }

      if (highestRisk === null || RISK_SCORES[overall] > RISK_SCORES[highestRisk]) {
        highestRisk = overall;
      }
    }

    let avgScore: number | null;
    if (weightedMilesSum > 0) {
      avgScore = weightedScoreSum / weightedMilesSum;
    } else if (evaluatedCount > 0) {
      avgScore = simpleScoreSum / evaluatedCount;
    } else {
      avgScore = null;
    }

    let safetyStatus: SafetyStatus;
    if (noTravelCount > 0 || milesByRisk.no_travel > 0) {
      safetyStatus = 'unsafe_no_travel';
    } else if (countsByRisk.severe > 0 || milesByRisk.severe > 0) {
      safetyStatus = 'high_caution';
    } else if (countsByRisk.high > 0 || milesByRisk.high > 0) {
      safetyStatus = 'moderate_caution';
    } else {
      safetyStatus = 'safe';
    }

    const roundedMiles: Record<RiskLevel, number> = {
      low: roundTo(milesByRisk.low, 2),
      moderate: roundTo(milesByRisk.moderate, 2),
      high: roundTo(milesByRisk.high, 2),
      severe: roundTo(milesByRisk.severe, 2),
      no_travel: roundTo(milesByRisk.no_travel, 2),
    };

    const hasNoTravel = noTravelCount > 0 || roundedMiles.no_travel > 0;

    return {
      route_id: route.route_id,
      summary: route.summary,
      total_distance_miles: route.total_distance_miles,
      duration_seconds: route.duration_seconds,
      low_risk_miles: roundedMiles.low,
      moderate_risk_miles: roundedMiles.moderate,
      high_risk_miles: roundedMiles.high,
      severe_risk_miles: roundedMiles.severe,
      no_travel_miles: roundedMiles.no_travel,
      average_risk_score: avgScore !== null ? roundTo(avgScore, 4) : null,
      highest_risk: highestRisk,
      checkpoint_count: route.checkpoints.length,
      evaluated_checkpoint_count: evaluatedCount,
      risky_checkpoint_count: riskyCount,
      no_travel_checkpoint_count: noTravelCount,
      counts_by_risk: countsByRisk,
      miles_by_risk: roundedMiles,
      safety_status: safetyStatus,
      has_no_travel: hasNoTravel,
    };
  }

  private explainWinner(
    winner: AggregatedRoute,
    runnerUp: AggregatedRoute,
  ): { decidingFactor: string; reason: string } {
    if (!winner.has_no_travel && runnerUp.has_no_travel) {
      return {
        decidingFactor: 'no_travel_safety_gate',
        reason: `Recommended ${winner.summary} because it is safe to travel while ${runnerUp.summary} contains ${runnerUp.no_travel_miles.toFixed(1)} mi of No Travel conditions.`,
      };
    }

    if (roundTo(winner.severe_risk_miles, 2) < roundTo(runnerUp.severe_risk_miles, 2)) {
      const saved = runnerUp.severe_risk_miles - winner.severe_risk_miles;
      return {
        decidingFactor: 'severe_miles',
        reason: `Recommended ${winner.summary} for ${saved.toFixed(1)} fewer Severe-risk miles (${winner.severe_risk_miles.toFixed(1)} mi vs ${runnerUp.severe_risk_miles.toFixed(1)} mi on ${runnerUp.summary}).`,
      };
    }

    if (roundTo(winner.high_risk_miles, 2) < roundTo(runnerUp.high_risk_miles, 2)) {
      const saved = runnerUp.high_risk_miles - winner.high_risk_miles;
      return {
        decidingFactor: 'high_miles',
        reason: `Tied on Severe-risk miles (${winner.severe_risk_miles.toFixed(1)} mi); recommended ${winner.summary} for ${saved.toFixed(1)} fewer High-risk miles (${winner.high_risk_miles.toFixed(1)} mi vs ${runnerUp.high_risk_miles.toFixed(1)} mi on ${runnerUp.summary}).`,
      };
    }

    const wAvg = winner.average_risk_score !== null ? winner.average_risk_score : 5.5;
    const rAvg = runnerUp.average_risk_score !== null ? runnerUp.average_risk_score : 5.5;
    if (roundTo(wAvg, 4) < roundTo(rAvg, 4)) {
      return {
        decidingFactor: 'average_risk',
        reason: `Tied on Severe and High-risk miles; recommended ${winner.summary} for lower distance-weighted average risk (${wAvg.toFixed(2)} vs ${rAvg.toFixed(2)} on ${runnerUp.summary}).`,
      };
    }

    const savedMin = Math.max(0, (runnerUp.duration_seconds - winner.duration_seconds) / 60);
    return {
      decidingFactor: 'travel_time',
      reason: `Equal weather risk profile across top routes; recommended ${winner.summary} for ${savedMin.toFixed(0)} min shorter travel time.`,
    };
  }

  private buildDelta(
    baseline: AggregatedRoute,
    candidate: AggregatedRoute,
    isBaseline: boolean,
  ): RouteDeltaVsRecommended {
    const noTravelDelta = candidate.no_travel_miles - baseline.no_travel_miles;
    const severeDelta = candidate.severe_risk_miles - baseline.severe_risk_miles;
    const highDelta = candidate.high_risk_miles - baseline.high_risk_miles;
    const avgDelta =
      candidate.average_risk_score !== null && baseline.average_risk_score !== null
        ? candidate.average_risk_score - baseline.average_risk_score
        : null;
    const durDeltaSec = candidate.duration_seconds - baseline.duration_seconds;
    const durDeltaMin = durDeltaSec / 60;
    const distDelta = candidate.total_distance_miles - baseline.total_distance_miles;
    const riskyDelta = candidate.risky_checkpoint_count - baseline.risky_checkpoint_count;

    let summary: string;
    if (isBaseline) {
      summary = candidate.has_no_travel
        ? 'Baseline least-exposed route (all routes unsafe).'
        : 'Recommended optimal route.';
    } else {
      const riskDiffs: string[] = [];
      if (candidate.has_no_travel && !baseline.has_no_travel) {
        riskDiffs.push(`+${candidate.no_travel_miles.toFixed(1)} No Travel mi (unsafe)`);
      } else if (roundTo(noTravelDelta, 2) > 0) {
        riskDiffs.push(`+${noTravelDelta.toFixed(1)} more No Travel mi`);
      }
      if (roundTo(severeDelta, 2) > 0) {
        riskDiffs.push(`+${severeDelta.toFixed(1)} more Severe mi`);
      }
      if (roundTo(highDelta, 2) > 0) {
        riskDiffs.push(`+${highDelta.toFixed(1)} more High-risk mi`);
      }
      if (riskDiffs.length === 0 && avgDelta !== null && roundTo(avgDelta, 3) > 0) {
        riskDiffs.push(`+${avgDelta.toFixed(2)} higher avg risk`);
      }

      const timeStr = formatDurationDiff(durDeltaSec);
      if (riskDiffs.length > 0) {
        if (durDeltaSec < -60) {
          summary = `${timeStr}, but carries ${riskDiffs.join(', ')}.`;
        } else if (durDeltaSec > 60) {
          summary = `${timeStr} and carries ${riskDiffs.join(', ')}.`;
        } else {
          summary = `Carries ${riskDiffs.join(', ')}.`;
        }
      } else {
        summary = `Similar weather risk, ${timeStr}.`;
      }
    }

    return {
      baseline_route_id: baseline.route_id,
      is_baseline: isBaseline,
      no_travel_miles_delta: roundTo(noTravelDelta, 2),
      severe_miles_delta: roundTo(severeDelta, 2),
      high_miles_delta: roundTo(highDelta, 2),
      average_risk_delta: avgDelta !== null ? roundTo(avgDelta, 3) : null,
      duration_seconds_delta: roundTo(durDeltaSec, 1),
      duration_minutes_delta: roundTo(durDeltaMin, 1),
      distance_miles_delta: roundTo(distDelta, 2),
      risky_checkpoints_delta: riskyDelta,
      summary,
    };
  }
}
