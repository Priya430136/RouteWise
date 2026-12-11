/**
 * Douglas-Peucker polyline simplification for optimizing large GeoJSON
 * highway geometries before rendering in React Leaflet.
 */

export type LatLngTuple = [number, number];

function perpendicularDistanceSq(
  point: LatLngTuple,
  lineStart: LatLngTuple,
  lineEnd: LatLngTuple,
): number {
  const [px, py] = point;
  const [x1, y1] = lineStart;
  const [x2, y2] = lineEnd;

  const dx = x2 - x1;
  const dy = y2 - y1;

  if (dx === 0 && dy === 0) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }

  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

/**
 * Iterative Douglas-Peucker simplification (avoids recursion depth limits
 * on long cross-country polylines with 10,000+ vertices).
 *
 * Default tolerance 0.00045 degrees (~50 meters) keeps interstate curves sharp
 * at regional & corridor zooms while cutting vertex count by 70–90%.
 */
export function simplifyLatLngs(
  points: LatLngTuple[],
  toleranceDegrees = 0.00045,
): LatLngTuple[] {
  if (points.length <= 2) {
    return points;
  }

  const tolSq = toleranceDegrees * toleranceDegrees;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [startIdx, endIdx] = stack.pop()!;
    let maxDistSq = -1;
    let maxIdx = -1;

    for (let i = startIdx + 1; i < endIdx; i += 1) {
      const distSq = perpendicularDistanceSq(points[i], points[startIdx], points[endIdx]);
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        maxIdx = i;
      }
    }

    if (maxDistSq > tolSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([startIdx, maxIdx]);
      stack.push([maxIdx, endIdx]);
    }
  }

  const simplified: LatLngTuple[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i] === 1) {
      simplified.push(points[i]);
    }
  }
  return simplified;
}

/**
 * Converts GeoJSON [longitude, latitude] coordinates to Leaflet [latitude, longitude]
 * tuples and simplifies dense corridors above 250 vertices.
 */
export function prepareRouteLatLngs(
  geoJsonCoords: [number, number][],
  toleranceDegrees = 0.00045,
): LatLngTuple[] {
  const latLngs: LatLngTuple[] = geoJsonCoords.map(([lng, lat]) => [lat, lng]);
  if (latLngs.length <= 250) {
    return latLngs;
  }
  return simplifyLatLngs(latLngs, toleranceDegrees);
}
