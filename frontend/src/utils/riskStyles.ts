import type { SafetyStatus } from '../types/analysis';
import type { RiskLevel } from '../types/api';

export interface RiskPresentation {
  label: string;
  textClass: string;
  surfaceClass: string;
  borderClass: string;
  swatchHex: string;
}

/**
 * Exact Phase 7 risk marker palette:
 *   Green: Low | Yellow: Moderate | Orange: High | Red: Severe | Dark Red: No Travel
 * Paired with WCAG-AA text contrast classes for labels.
 */
export const RISK_PRESENTATION: Record<RiskLevel, RiskPresentation> = {
  low: {
    label: 'Low',
    textClass: 'text-emerald-700',
    surfaceClass: 'bg-emerald-50/70',
    borderClass: 'border-emerald-200',
    swatchHex: '#16A34A',
  },
  moderate: {
    label: 'Moderate',
    textClass: 'text-amber-700',
    surfaceClass: 'bg-amber-50/80',
    borderClass: 'border-amber-200',
    swatchHex: '#EAB308',
  },
  high: {
    label: 'High',
    textClass: 'text-orange-700',
    surfaceClass: 'bg-orange-50/80',
    borderClass: 'border-orange-200',
    swatchHex: '#F97316',
  },
  severe: {
    label: 'Severe',
    textClass: 'text-red-600',
    surfaceClass: 'bg-red-50/80',
    borderClass: 'border-red-200',
    swatchHex: '#EF4444',
  },
  no_travel: {
    label: 'No Travel',
    textClass: 'text-red-900',
    surfaceClass: 'bg-red-100/80',
    borderClass: 'border-red-300',
    swatchHex: '#7F1D1D',
  },
};

/**
 * Distinguishable corridor line palette for up to 3 alternative routes on the map.
 * Recommended route gets elevated Teal (#0F766E); alternatives use distinct fleet blues/indigos.
 */
export const ROUTE_CORRIDOR_COLORS = [
  '#0F766E', // Deep Teal
  '#2563EB', // Fleet Blue
  '#7C3AED', // Corridor Violet
] as const;

export function getRouteCorridorColor(routeIndex: number, isRecommended: boolean): string {
  if (isRecommended) {
    return '#0F766E';
  }
  const paletteIndex = (routeIndex % ROUTE_CORRIDOR_COLORS.length + ROUTE_CORRIDOR_COLORS.length) % ROUTE_CORRIDOR_COLORS.length;
  // Avoid duplicating the teal reserved for the recommended route if another route is recommended
  const color = ROUTE_CORRIDOR_COLORS[paletteIndex];
  return color === '#0F766E' ? '#334155' : color;
}

export interface SafetyStatusPresentation {
  label: string;
  shortLabel: string;
  textClass: string;
  surfaceClass: string;
}

export const SAFETY_STATUS_PRESENTATION: Record<SafetyStatus, SafetyStatusPresentation> = {
  safe: {
    label: 'Safe to Dispatch',
    shortLabel: 'Safe',
    textClass: 'text-teal-700',
    surfaceClass: 'bg-teal-50/70',
  },
  moderate_caution: {
    label: 'Moderate Caution',
    shortLabel: 'Moderate Caution',
    textClass: 'text-amber-700',
    surfaceClass: 'bg-amber-50/80',
  },
  high_caution: {
    label: 'High Caution (Severe Miles)',
    shortLabel: 'High Caution',
    textClass: 'text-rose-700',
    surfaceClass: 'bg-rose-50/80',
  },
  unsafe_no_travel: {
    label: 'Unsafe — No Travel',
    shortLabel: 'Unsafe · No Travel',
    textClass: 'text-red-900',
    surfaceClass: 'bg-red-100/80',
  },
};

export function getRiskPresentation(level: RiskLevel | null): RiskPresentation {
  if (!level) {
    return {
      label: 'Unavailable',
      textClass: 'text-slate-500',
      surfaceClass: 'bg-slate-50',
      borderClass: 'border-slate-200',
      swatchHex: '#64748B',
    };
  }
  return RISK_PRESENTATION[level];
}

export function getSafetyStatusPresentation(status: SafetyStatus): SafetyStatusPresentation {
  return SAFETY_STATUS_PRESENTATION[status];
}
