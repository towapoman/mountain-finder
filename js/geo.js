// Earth geometry. All angles in radians unless the name ends in "deg".
export const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const REFRACTION = 0.13;            // light bends down by this share of the Earth's curve
const A = 6378137, E2 = 0.00669437999014;  // WGS84 / ETRS89

export function ecef(latDeg, lonDeg, h = 0) {
  const la = latDeg * D2R, lo = lonDeg * D2R, s = Math.sin(la), c = Math.cos(la);
  const n = A / Math.sqrt(1 - E2 * s * s);
  return [(n + h) * c * Math.cos(lo), (n + h) * c * Math.sin(lo), (n * (1 - E2) + h) * s];
}

// A local frame at a point: turns azimuth + distance into coordinates and back, on the ellipsoid.
export function frame(latDeg, lonDeg) {
  const la = latDeg * D2R, lo = lonDeg * D2R;
  const sla = Math.sin(la), cla = Math.cos(la), slo = Math.sin(lo), clo = Math.cos(lo);
  const o = ecef(latDeg, lonDeg);
  const e = [-slo, clo, 0], n = [-sla * clo, -sla * slo, cla], u = [cla * clo, cla * slo, sla];
  const w = 1 - E2 * sla * sla, N = A / Math.sqrt(w), M = A * (1 - E2) / (w * Math.sqrt(w));
  const radius = az => 1 / (Math.cos(az) ** 2 / M + Math.sin(az) ** 2 / N);
  return {
    radius,
    // point at ground distance d along azimuth az -> [lat, lon] in degrees
    along(az, d) {
      const R = radius(az), g = d / R, t = R * Math.sin(g), drop = R * (1 - Math.cos(g));
      const te = t * Math.sin(az), tn = t * Math.cos(az);
      const x = o[0] + te * e[0] + tn * n[0] - drop * u[0];
      const y = o[1] + te * e[1] + tn * n[1] - drop * u[1];
      const z = o[2] + tn * n[2] - drop * u[2];
      return [Math.atan2(z, Math.hypot(x, y) * (1 - E2)) * R2D, Math.atan2(y, x) * R2D];
    },
    // [azimuth 0..2pi, ground distance] of another point
    to(lat2, lon2) {
      const p = ecef(lat2, lon2), dx = p[0] - o[0], dy = p[1] - o[1], dz = p[2] - o[2];
      const E = dx * e[0] + dy * e[1], Nn = dx * n[0] + dy * n[1] + dz * n[2], U = dx * u[0] + dy * u[1] + dz * u[2];
      const az = (Math.atan2(E, Nn) + 2 * Math.PI) % (2 * Math.PI), R = radius(az);
      return [az, R * Math.atan2(Math.hypot(E, Nn), R + U)];
    },
  };
}

// Tangent of the apparent height of a point h metres high at distance d, seen from h0.
export function slope(h, d, h0, R) {
  const g = d / R;
  return ((R + h) * Math.cos(g) - R - h0) / ((R + h) * Math.sin(g)) + REFRACTION * g / 2;
}
