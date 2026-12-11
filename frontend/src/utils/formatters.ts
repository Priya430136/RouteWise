import type { AnalyzedRoute } from '../types/analysis';

export function formatWeightLbs(weightLbs: number): string {
  return `${new Intl.NumberFormat('en-US').format(Math.round(weightLbs))} lb`;
}

export function formatMiles(miles: number): string {
  return `${miles.toFixed(1)} mi`;
}

export function formatDuration(durationSeconds: number): string {
  const totalMinutes = Math.max(0, Math.round(durationSeconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return `${minutes}m`;
  }
  if (minutes === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${minutes}m`;
}

export function formatIsoTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
}

export function formatShortTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
}

export function formatArrivalTime(departureIso: string, durationSeconds: number): string {
  const dep = new Date(departureIso);
  if (Number.isNaN(dep.getTime())) {
    return '—';
  }
  const arrival = new Date(dep.getTime() + durationSeconds * 1000);
  return formatIsoTimestamp(arrival.toISOString());
}

export function formatWind(mph: number | null): string {
  return mph === null ? '—' : `${mph.toFixed(1)} mph`;
}

export function formatPrecip(inHr: number | null): string {
  return inHr === null ? '—' : `${inHr.toFixed(2)} in/hr`;
}

export function formatTemp(tempF: number | null): string {
  return tempF === null ? '—' : `${Math.round(tempF)}°F`;
}

export function formatRiskScore(score: number | null): string {
  return score === null ? '—' : `${score.toFixed(2)} / 5.00`;
}

export function getDefaultDepartureDateTime(): { date: string; time: string } {
  const target = new Date(Date.now() + 2 * 60 * 60 * 1000);
  target.setMinutes(0, 0, 0);
  const year = target.getFullYear();
  const month = String(target.getMonth() + 1).padStart(2, '0');
  const day = String(target.getDate()).padStart(2, '0');
  const hours = String(target.getHours()).padStart(2, '0');
  const minutes = String(target.getMinutes()).padStart(2, '0');
  return {
    date: `${year}-${month}-${day}`,
    time: `${hours}:${minutes}`,
  };
}

export function buildCheckpointsCsv(route: AnalyzedRoute): string {
  const headers = [
    'Checkpoint',
    'Mile Marker',
    'Segment Miles',
    'ETA (ISO)',
    'Latitude',
    'Longitude',
    'Wind (mph)',
    'Wind Gusts (mph)',
    'Rain (in/hr)',
    'Snow (in/hr)',
    'Temp (F)',
    'Wind Risk',
    'Rain Risk',
    'Snow Risk',
    'Overall Risk',
    'No Travel',
    'Reason',
  ];

  const escapeCell = (value: string | number | boolean | null): string => {
    const str = value === null ? '' : String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = route.checkpoints.map((cp) => [
    cp.checkpoint_index + 1,
    cp.mile_marker.toFixed(1),
    cp.segment_miles.toFixed(1),
    cp.estimated_arrival_time,
    cp.latitude.toFixed(5),
    cp.longitude.toFixed(5),
    cp.weather?.wind_speed_mph ?? '',
    cp.weather?.wind_gusts_mph ?? '',
    cp.weather?.rain_in_hr ?? '',
    cp.weather?.snow_in_hr ?? '',
    cp.weather?.temperature_f ?? '',
    cp.risk.wind_risk ?? 'unavailable',
    cp.risk.rain_risk ?? 'unavailable',
    cp.risk.snow_risk ?? 'unavailable',
    cp.risk.overall_risk ?? 'unavailable',
    cp.risk.is_no_travel ? 'YES' : 'NO',
    cp.risk.reason,
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCell).join(',')).join('\n');
}
