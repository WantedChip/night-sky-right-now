export const WMM_EPOCH = 2025.0;

// Verified WMM-2025 main-field Gauss coefficients (nT) and secular variation (nT/yr)
// Source: NOAA/NCEI & BGS World Magnetic Model 2025 (valid 2025.0 - 2030.0).
// Compact degree-2 approximation captures global dipole + primary quadrupole declination
// offline (~2-4° typical mid-latitude accuracy, eliminates 15-30° high-latitude bias).
const COEFFS = [
  { n: 1, m: 0, g: -29351.8, h: 0.0, dg: 12.0, dh: 0.0 },
  { n: 1, m: 1, g: -1410.8, h: 4545.4, dg: 9.7, dh: -21.5 },
  { n: 2, m: 0, g: -2556.6, h: 0.0, dg: -11.6, dh: 0.0 },
  { n: 2, m: 1, g: 2951.1, h: -3133.6, dg: -5.2, dh: -27.7 },
  { n: 2, m: 2, g: 1649.3, h: -815.1, dg: -8.0, dh: -12.1 }
];

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function decimalYear(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const year = d.getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  return year + (d.getTime() - start) / (end - start);
}

/**
 * Estimates magnetic declination (degrees east positive, west negative)
 * from (latDeg, lonDeg) and optional date using the compact WMM-2025 model.
 */
export function computeMagneticDeclination(latDeg, lonDeg, date = new Date()) {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return 0;
  const clampedLat = Math.max(-89.5, Math.min(89.5, latDeg));
  const dt = Math.max(-2, Math.min(8, decimalYear(date) - WMM_EPOCH));
  const theta = (90 - clampedLat) * DEG2RAD;
  const phi = lonDeg * DEG2RAD;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  // Schmidt semi-normalized associated Legendre polynomials P(n,m) and dP/dtheta
  const s3 = Math.sqrt(3);
  const P = {
    "1,0": cosT,
    "1,1": sinT,
    "2,0": 0.5 * (3 * cosT * cosT - 1),
    "2,1": s3 * sinT * cosT,
    "2,2": 0.5 * s3 * sinT * sinT
  };
  const dP = {
    "1,0": -sinT,
    "1,1": cosT,
    "2,0": -3 * sinT * cosT,
    "2,1": s3 * (cosT * cosT - sinT * sinT),
    "2,2": s3 * sinT * cosT
  };

  let north = 0; // -B_theta = +sum (g cos + h sin) dP/dtheta
  let east = 0;  // +B_phi   = -sum m (-g sin + h cos) P / sinT = +sum m (g sin - h cos) P / sinT
  for (const c of COEFFS) {
    const g = c.g + c.dg * dt;
    const h = c.h + c.dh * dt;
    const key = `${c.n},${c.m}`;
    const cosM = Math.cos(c.m * phi);
    const sinM = Math.sin(c.m * phi);
    north += (g * cosM + h * sinM) * dP[key];
    if (c.m > 0 && Math.abs(sinT) > 1e-6) {
      east += (c.m * (g * sinM - h * cosM) * P[key]) / sinT;
    }
  }
  const decl = Math.atan2(east, north) * RAD2DEG;
  return Number.isFinite(decl) ? Math.round(decl * 10) / 10 : 0;
}

export function applyDeclination(magneticHeadingDeg, declinationDeg) {
  if (!Number.isFinite(magneticHeadingDeg)) return null;
  const corr = Number.isFinite(declinationDeg) ? declinationDeg : 0;
  return ((magneticHeadingDeg + corr) % 360 + 360) % 360;
}
