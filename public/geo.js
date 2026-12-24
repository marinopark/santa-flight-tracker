// 좌표계 변환과 대권 항로 계산 (순수 함수)
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const EARTH_KM = 6371.0088;

// 횡축 메르카토르 정투영 (Snyder 급수식). 타원체 a, 역편평률 invF
function tmForward(lat, lon, o) {
  const a = o.a, f = 1 / o.invF, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const M = p => a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * p
    - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * p)
    + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * p)
    - (35 * e2 ** 3 / 3072) * Math.sin(6 * p));
  const p = lat * D2R, s = Math.sin(p), c = Math.cos(p), t = Math.tan(p);
  const N = a / Math.sqrt(1 - e2 * s * s), T = t * t, C = ep2 * c * c;
  const A = (lon - o.lon0) * D2R * c;
  const x = o.k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120);
  const y = o.k0 * (M(p) - M(o.lat0 * D2R) + N * t * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24
    + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
  return { e: x + o.fe, n: y + o.fn };
}

function toUTM(lat, lon) {
  if (lat > 84 || lat < -80) return null;
  const zone = Math.min(60, Math.floor((lon + 180) / 6) + 1);
  const band = 'CDEFGHJKLMNPQRSTUVWXX'[Math.floor((lat + 80) / 8)];
  const r = tmForward(lat, lon, { a: 6378137, invF: 298.257223563, lat0: 0, lon0: zone * 6 - 183, k0: 0.9996, fe: 500000, fn: lat < 0 ? 10000000 : 0 });
  return { zone, band, south: lat < 0, epsg: (lat < 0 ? 32700 : 32600) + zone, e: r.e, n: r.n };
}

// 한국 통합기준 좌표계 UTM-K (EPSG:5179, GRS80)
function toUTMK(lat, lon) {
  if (lat < 28 || lat > 44 || lon < 120 || lon > 136) return null;
  return tmForward(lat, lon, { a: 6378137, invF: 298.257222101, lat0: 38, lon0: 127.5, k0: 0.9996, fe: 1000000, fn: 2000000 });
}

function toWebMercator(lat, lon) {
  if (Math.abs(lat) > 85.0511) return null;
  const R = 6378137;
  return { e: R * lon * D2R, n: R * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)) };
}

function toDMS(v, pos, neg) {
  const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
  return d + '°' + String(m).padStart(2, '0') + '′' + s.toFixed(1).padStart(4, '0') + '″' + (v >= 0 ? pos : neg);
}

// 단위 구면 벡터 (three.js 구 UV와 맞춘 축)
function llToXYZ(lat, lon) {
  const p = lat * D2R, l = lon * D2R;
  return [Math.cos(p) * Math.cos(l), Math.sin(p), -Math.cos(p) * Math.sin(l)];
}
function xyzToLL(v) {
  const n = Math.hypot(v[0], v[1], v[2]);
  return { lat: Math.asin(v[1] / n) * R2D, lon: Math.atan2(-v[2], v[0]) * R2D };
}
function gcAngle(a, b) {
  return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
}
function gcPoint(a, b, w, f) {
  if (w < 1e-6) return a.slice();
  const s = Math.sin(w), k1 = Math.sin((1 - f) * w) / s, k2 = Math.sin(f * w) / s;
  return [a[0] * k1 + b[0] * k2, a[1] * k1 + b[1] * k2, a[2] * k1 + b[2] * k2];
}
// p에서 b로 향하는 진방위(도)와 접선 벡터
function gcBearing(p, b) {
  const d = p[0] * b[0] + p[1] * b[1] + p[2] * b[2];
  let t = [b[0] - p[0] * d, b[1] - p[1] * d, b[2] - p[2] * d];
  let tl = Math.hypot(t[0], t[1], t[2]);
  let n = [-p[0] * p[1], 1 - p[1] * p[1], -p[2] * p[1]];
  const nl = Math.hypot(n[0], n[1], n[2]) || 1;
  n = n.map(v => v / nl);
  if (tl < 1e-9) { t = n; tl = 1; }
  t = t.map(v => v / tl);
  const e = [n[1] * p[2] - n[2] * p[1], n[2] * p[0] - n[0] * p[2], n[0] * p[1] - n[1] * p[0]];
  const brg = Math.atan2(t[0] * e[0] + t[1] * e[1] + t[2] * e[2], t[0] * n[0] + t[1] * n[1] + t[2] * n[2]) * R2D;
  return { deg: (brg + 360) % 360, tangent: t };
}

// 가감속 구간이 있는 운항 프로필: 시간 비율 tau → 거리 비율
const RAMP = 0.06;
function profile(tau) {
  const a = RAMP, k = 1 - a;
  if (tau <= 0) return 0; if (tau >= 1) return 1;
  if (tau < a) return tau * tau / (2 * a) / k;
  if (tau > 1 - a) return 1 - (1 - tau) * (1 - tau) / (2 * a) / k;
  return (tau - a / 2) / k;
}
function speedFactor(tau) {
  if (tau <= 0 || tau >= 1) return 0;
  return Math.min(1, tau / RAMP, (1 - tau) / RAMP);
}
function profileInverse(f) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; profile(m) < f ? lo = m : hi = m; }
  return (lo + hi) / 2;
}
if (typeof module !== 'undefined') module.exports = { toUTM, toUTMK, toWebMercator, toDMS, llToXYZ, xyzToLL, gcAngle, gcPoint, gcBearing, profile, profileInverse, EARTH_KM };
