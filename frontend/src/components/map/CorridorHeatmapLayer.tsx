import { memo, useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { AnalyzedRoute, CorridorHeatmapPoint } from '../../types/analysis';

export type HeatmapMetric = 'risk' | 'wind' | 'precip';

interface CorridorHeatmapLayerProps {
  visible: boolean;
  metric: HeatmapMetric;
  routes: AnalyzedRoute[];
  heatmapPoints: CorridorHeatmapPoint[];
  hourOffset: number;
  useProjectedCheckpoints: boolean;
}

interface HeatSample {
  lat: number;
  lng: number;
  intensity: number; // 0..1 normalized intensity
  rgb: [number, number, number];
  alpha: number;
}

const HEATMAP_PANE_NAME = 'routewiseHeatmapPane';

function getVisualForRiskScore(score: number): {
  rgb: [number, number, number];
  alpha: number;
  intensity: number;
} {
  if (score >= 4.5) {
    return { rgb: [127, 29, 29], alpha: 0.68, intensity: 1.0 }; // Dark red (No Travel)
  }
  if (score >= 3.5) {
    return { rgb: [239, 68, 68], alpha: 0.56, intensity: 0.84 }; // Red (Severe)
  }
  if (score >= 2.5) {
    return { rgb: [249, 115, 22], alpha: 0.46, intensity: 0.68 }; // Orange (High)
  }
  if (score >= 1.5) {
    return { rgb: [234, 179, 8], alpha: 0.36, intensity: 0.52 }; // Yellow (Moderate)
  }
  return { rgb: [22, 163, 74], alpha: 0.22, intensity: 0.34 }; // Green (Low)
}

function getVisualForWind(mph: number): {
  rgb: [number, number, number];
  alpha: number;
  intensity: number;
} {
  if (mph >= 55) return { rgb: [127, 29, 29], alpha: 0.68, intensity: 1.0 };
  if (mph >= 45) return { rgb: [239, 68, 68], alpha: 0.56, intensity: 0.85 };
  if (mph >= 35) return { rgb: [249, 115, 22], alpha: 0.46, intensity: 0.68 };
  if (mph >= 25) return { rgb: [234, 179, 8], alpha: 0.36, intensity: 0.52 };
  return { rgb: [22, 163, 74], alpha: 0.2, intensity: 0.32 };
}

function getVisualForPrecip(rainInHr: number, snowInHr: number): {
  rgb: [number, number, number];
  alpha: number;
  intensity: number;
} {
  if (rainInHr > 1.0 || snowInHr > 3.0) {
    return { rgb: [127, 29, 29], alpha: 0.68, intensity: 1.0 };
  }
  if (rainInHr >= 0.5 || snowInHr >= 2.0) {
    return { rgb: [239, 68, 68], alpha: 0.56, intensity: 0.84 };
  }
  if (rainInHr >= 0.25 || snowInHr >= 1.0) {
    return { rgb: [249, 115, 22], alpha: 0.46, intensity: 0.68 };
  }
  if (rainInHr >= 0.1 || snowInHr >= 0.5) {
    return { rgb: [234, 179, 8], alpha: 0.36, intensity: 0.52 };
  }
  if (rainInHr > 0 || snowInHr > 0) {
    return { rgb: [14, 165, 233], alpha: 0.28, intensity: 0.4 };
  }
  return { rgb: [22, 163, 74], alpha: 0.16, intensity: 0.28 };
}

function resolveMetricVisual(
  metric: HeatmapMetric,
  score: number | null,
  wind: number | null,
  rain: number | null,
  snow: number | null,
): { rgb: [number, number, number]; alpha: number; intensity: number } | null {
  if (metric === 'wind') {
    return wind !== null ? getVisualForWind(wind) : null;
  }
  if (metric === 'precip') {
    if (rain === null && snow === null) return null;
    return getVisualForPrecip(rain ?? 0, snow ?? 0);
  }
  return score !== null ? getVisualForRiskScore(score) : null;
}

function buildCorridorSamples(
  routes: AnalyzedRoute[],
  heatmapPoints: CorridorHeatmapPoint[],
  hourOffset: number,
  metric: HeatmapMetric,
  useProjectedCheckpoints: boolean,
): HeatSample[] {
  const samples: HeatSample[] = [];

  // Both 'shifted_eta' and 'corridor_snapshot' project every route's checkpoints accurately
  // (including simulated load weights and strict null handling for unavailable slots).
  if (routes.length > 0 && (useProjectedCheckpoints || heatmapPoints.length > 0)) {
    for (const route of routes) {
      const cps = route.checkpoints;
      for (let i = 0; i < cps.length; i += 1) {
        const cp = cps[i];
        const score = cp.risk.risk_score;
        const wind = cp.weather?.wind_speed_mph ?? null;
        const rain = cp.weather?.rain_in_hr ?? null;
        const snow = cp.weather?.snow_in_hr ?? null;

        const visual = resolveMetricVisual(metric, score, wind, rain, snow);
        if (!visual) {
          continue;
        }

        samples.push({
          lat: cp.latitude,
          lng: cp.longitude,
          ...visual,
        });

        // Add smooth midpoint blend between consecutive available checkpoints on the same route
        if (i + 1 < cps.length) {
          const next = cps[i + 1];
          const nextScore = next.risk.risk_score;
          const nextWind = next.weather?.wind_speed_mph ?? null;
          const nextRain = next.weather?.rain_in_hr ?? null;
          const nextSnow = next.weather?.snow_in_hr ?? null;

          const nextVisual = resolveMetricVisual(metric, nextScore, nextWind, nextRain, nextSnow);
          if (nextVisual) {
            const midVisual =
              metric === 'wind' && wind !== null && nextWind !== null
                ? getVisualForWind((wind + nextWind) / 2)
                : metric === 'precip'
                  ? getVisualForPrecip(
                      ((rain ?? 0) + (nextRain ?? 0)) / 2,
                      ((snow ?? 0) + (nextSnow ?? 0)) / 2,
                    )
                  : score !== null && nextScore !== null
                    ? getVisualForRiskScore((score + nextScore) / 2)
                    : null;

            if (midVisual) {
              samples.push({
                lat: (cp.latitude + next.latitude) / 2,
                lng: (cp.longitude + next.longitude) / 2,
                rgb: midVisual.rgb,
                alpha: midVisual.alpha * 0.78,
                intensity: midVisual.intensity * 0.9,
              });
            }
          }
        }
      }
    }
    return samples;
  }

  for (const pt of heatmapPoints) {
    const slot = pt.hourly[hourOffset];
    if (!slot) continue;
    const visual = resolveMetricVisual(
      metric,
      slot.risk_score,
      slot.wind_speed_mph,
      slot.rain_in_hr,
      slot.snow_in_hr,
    );
    if (!visual) continue;
    samples.push({
      lat: pt.latitude,
      lng: pt.longitude,
      ...visual,
    });
  }

  return samples;
}

/**
 * High-performance HTML5 Canvas heatmap mounted inside a dedicated Leaflet pane
 * (zIndex 350) strictly beneath route polylines (400+) and checkpoint markers (600+).
 */
export const CorridorHeatmapLayer = memo(function CorridorHeatmapLayer({
  visible,
  metric,
  routes,
  heatmapPoints,
  hourOffset,
  useProjectedCheckpoints,
}: CorridorHeatmapLayerProps) {
  const map = useMap();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    let pane = map.getPane(HEATMAP_PANE_NAME);
    if (!pane) {
      pane = map.createPane(HEATMAP_PANE_NAME);
      pane.style.zIndex = '350';
      pane.style.pointerEvents = 'none';
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'leaflet-layer';
    canvas.style.position = 'absolute';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.pointerEvents = 'none';
    pane.appendChild(canvas);
    canvasRef.current = canvas;

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      canvas.remove();
      canvasRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const size = map.getSize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== Math.round(size.x * dpr) || canvas.height !== Math.round(size.y * dpr)) {
        canvas.width = Math.round(size.x * dpr);
        canvas.height = Math.round(size.y * dpr);
        canvas.style.width = `${size.x}px`;
        canvas.style.height = `${size.y}px`;
      }

      const topLeft = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(canvas, topLeft);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);

      if (!visible) return;

      const samples = buildCorridorSamples(
        routes,
        heatmapPoints,
        hourOffset,
        metric,
        useProjectedCheckpoints,
      );
      if (samples.length === 0) return;

      const zoom = map.getZoom();
      // Scale blur radius harmoniously with zoom level so corridor stays cohesive
      const baseRadius = Math.max(24, Math.min(64, zoom * 5.2));

      // Draw lower-intensity blobs first so higher-risk cells stand out cleanly on top
      samples.sort((a, b) => a.intensity - b.intensity);

      for (const sample of samples) {
        const pt = map.latLngToContainerPoint([sample.lat, sample.lng]);
        if (
          pt.x < -baseRadius ||
          pt.y < -baseRadius ||
          pt.x > size.x + baseRadius ||
          pt.y > size.y + baseRadius
        ) {
          continue;
        }

        const radius = baseRadius * (0.8 + sample.intensity * 0.45);
        const [r, g, b] = sample.rgb;
        const grad = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, radius);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${sample.alpha})`);
        grad.addColorStop(0.52, `rgba(${r}, ${g}, ${b}, ${sample.alpha * 0.45})`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const scheduleDraw = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        draw();
      });
    };

    scheduleDraw();
    map.on('move', scheduleDraw);
    map.on('zoomend', scheduleDraw);
    map.on('resize', scheduleDraw);

    return () => {
      map.off('move', scheduleDraw);
      map.off('zoomend', scheduleDraw);
      map.off('resize', scheduleDraw);
    };
  }, [map, visible, metric, routes, heatmapPoints, hourOffset, useProjectedCheckpoints]);

  return null;
});
