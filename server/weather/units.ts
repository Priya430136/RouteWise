const KMH_TO_MPH = 0.6213711922;
const MS_TO_MPH = 2.2369362921;
const KNOTS_TO_MPH = 1.150779448;
const MM_PER_INCH = 25.4;
const CM_PER_INCH = 2.54;

function parseFinite(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function convertWindToMph(value: unknown, unit: string): number | null {
  const num = parseFinite(value);
  if (num === null) return null;
  const normalized = unit.trim().toLowerCase();
  if (normalized === 'mp/h' || normalized === 'mph' || normalized === 'mi/h') {
    return Math.max(0, num);
  }
  if (normalized === 'km/h' || normalized === 'kmh' || normalized === 'kph') {
    return Math.max(0, num * KMH_TO_MPH);
  }
  if (normalized === 'm/s' || normalized === 'ms') {
    return Math.max(0, num * MS_TO_MPH);
  }
  if (normalized === 'kn' || normalized === 'kt' || normalized === 'kts' || normalized === 'knots') {
    return Math.max(0, num * KNOTS_TO_MPH);
  }
  return Math.max(0, num);
}

/**
 * Converts hourly rain or snowfall depth into inches/hour.
 * Explicitly inspects unit metadata because Open-Meteo often returns snowfall in cm
 * even when precipitation_unit=inch is requested.
 */
export function convertPrecipitationToInHr(value: unknown, unit: string): number | null {
  const num = parseFinite(value);
  if (num === null) return null;
  const normalized = unit.trim().toLowerCase();
  if (normalized.includes('inch') || normalized === 'in' || normalized === 'in/h' || normalized === 'in/hr') {
    return Math.max(0, num);
  }
  if (normalized.includes('cm')) {
    return Math.max(0, num / CM_PER_INCH);
  }
  if (normalized.includes('mm')) {
    return Math.max(0, num / MM_PER_INCH);
  }
  return Math.max(0, num);
}

export function convertTemperatureToFahrenheit(value: unknown, unit: string): number | null {
  const num = parseFinite(value);
  if (num === null) return null;
  const normalized = unit.trim().toLowerCase();
  if (normalized.includes('f')) return num;
  if (normalized.includes('c')) return (num * 9) / 5 + 32;
  return num;
}
