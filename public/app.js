'use strict';
const $ = id => document.getElementById(id);
const BASE = { lat: -78.5, lon: 106.8 };              // fictional Santa base
const EXAMPLE = { id: 'example', lat: 37.57, lon: 126.98, name: 'Seoul City Hall (sample)', src: 'example', at: 0 };
const VMAX_KT = 1950, KT_KMH = 1.852, CRUISE_FT = 45000;
const FIXES = ['DASHR', 'DANCR', 'PRNCR', 'VIXEN', 'COMET', 'CUPID', 'DONDR', 'BLITZ'];
const LIST_MAX = 40, WIN = 8, LSEG = 48, DUP_KM = 1;   // the panel lists the latest stops; the globe draws the legs around Santa
const DROP_S = 200;   // simulated seconds Santa stays at each stop to drop gifts
const LIVE_K = 20;    // the shared live flight runs this many times faster than the sleigh's stated speed
const BASE_NAME = 'Santa Base (Antarctica)';
const fmt = (n, d = 0) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const hhmm = ms => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const zulu = ms => new Date(ms).toISOString().slice(11, 16) + 'Z';
const llText = (lat, lon) => Math.abs(lat).toFixed(2) + '°' + (lat >= 0 ? 'N' : 'S') + ' ' + Math.abs(lon).toFixed(2) + '°' + (lon >= 0 ? 'E' : 'W');
const short = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const r2 = v => Math.round(v * 100) / 100;
const stopId = (lat, lon) => 'c' + Math.round(lat * 100) + '_' + Math.round(lon * 100);

/* ---------- journey state: base → stop 1 → stop 2 … ---------- */
const S = { stops: [], legs: [], total: 1, totalKm: 0, dep: Date.now(), epoch: Date.now(), live: true, stopSeg: [], simT: 0, playing: true, mul: 240, follow: true, sel: 0, isExample: true, hidden: 0 };
let shared = [], local = [], sharedSeen = false;
const exAt = Date.now() - 200000;   // the sample flight opens about a third of the way in
const clock = t => S.live ? S.epoch + t * 1000 / LIVE_K : S.dep + t * 1000;
const normKey = q => q.toLowerCase().replace(/[\s,.\-()]/g, '');
const baseV = llToXYZ(BASE.lat, BASE.lon);
const kmBetween = (a, b) => gcAngle(llToXYZ(a.lat, a.lon), llToXYZ(b.lat, b.lon)) * EARTH_KM;
let lastLeg = -1, lastUi = 0, lastScrub = -1;

function applyStops() {
  const byId = new Map();
  for (const d of local) byId.set(d.id, Object.assign({}, d, { saved: false }));
  for (const d of shared) byId.set(d.id, Object.assign({}, d, { saved: true }));
  let all = [...byId.values()].sort((a, b) => a.at - b.at);
  S.hidden = 0;
  const selId = S.stops[S.sel] && S.stops[S.sel].id;
  S.isExample = !all.length;
  S.stops = all.length ? all : [Object.assign({}, EXAMPLE, { at: exAt })];
  const k = S.stops.findIndex(d => d.id === selId);
  S.sel = k >= 0 ? k : S.stops.length - 1;
  rebuild();
  if (!S.live) S.simT = Math.min(S.simT, S.total);
}
function mkSeg(a, b, t0, stop, from) {
  const w = gcAngle(a, b), distKm = w * EARTH_KM;
  const durS = Math.max(60, distKm / (VMAX_KT * KT_KMH * (1 - RAMP)) * 3600);
  const n = Math.max(2, Math.min(FIXES.length, Math.round(distKm / 1800)));
  const wps = []; for (let j = 1; j <= n; j++) wps.push({ name: FIXES[j - 1], f: j / (n + 1) });
  return { a, b, w, distKm, durS, t0, stop, from, tauMax: 1, fmax: 1, end: t0 + durS, wps };
}
// Timeline in simulated seconds. Live: each stop is flown when it was added, and with nobody
// waiting Santa heads home (turning round in mid-air if a new address arrives). Replay: no gaps.
function rebuild() {
  const ep = S.stops[0].at, segs = []; S.epoch = ep; S.stopSeg = [];
  let tEnd = 0, pos = baseV, from = BASE_NAME, km = 0, seen = 0;
  const tis = S.stops.map(d => S.live ? Math.max(0, (d.at - ep) / 1000 * LIVE_K) : 0);
  S.stops.forEach((d, i) => {
    const ti = tis[i];
    if (i > 0 && ti > tEnd) {
      const h = mkSeg(pos, baseV, tEnd, -1, from);
      if (ti < tEnd + h.durS) {
        h.tauMax = (ti - tEnd) / h.durS; h.fmax = Math.max(0.001, profile(h.tauMax)); h.end = ti;
        h.wps = h.wps.filter(w => w.f <= h.fmax); pos = gcPoint(h.a, h.b, h.w, h.fmax); from = 'Mid-air turn';
      } else { pos = baseV; from = BASE_NAME; }
      km += h.distKm * h.fmax; segs.push(h); tEnd = h.end;
    }
    const L = mkSeg(pos, llToXYZ(d.lat, d.lon), Math.max(tEnd, ti), i, from);
    // with others already waiting when he sets off, Santa flies this leg faster (up to 8 times)
    while (seen < tis.length && tis[seen] <= L.t0) seen++;
    L.boost = S.live ? Math.min(8, Math.max(1, seen - i)) : 1; L.durS /= L.boost;
    L.end = L.t0 + L.durS + DROP_S; S.stopSeg[i] = L; segs.push(L);
    km += L.distKm; tEnd = L.end; pos = L.b; from = 'Stop ' + (i + 1) + ' · ' + d.name;
  });
  const h = mkSeg(pos, baseV, tEnd, -1, from); km += h.distKm; segs.push(h);
  S.legs = segs; S.total = h.end; S.totalKm = km; lastLeg = -1; lastUi = 0;
  $('toast').style.display = 'none';
  renderStops(); renderCRS();
  if (G) G.buildRoute();
}
function restart() { S.simT = 0; S.dep = Date.now(); S.playing = true; rebuild(); }

function renderCRS() {
  const d = S.stops[S.sel];
  $('crsH').textContent = 'Coordinates · stop ' + (S.sel + 1);
  const rows = [['WGS84 lat, lon (EPSG:4326)', 'Degrees on the globe, as GPS reports them.', d.lat.toFixed(4) + ', ' + d.lon.toFixed(4)],
    ['Degrees, minutes, seconds', 'The same position in the form used on charts.', toDMS(d.lat, 'N', 'S') + '\n' + toDMS(d.lon, 'E', 'W')]];
  const u = toUTM(d.lat, d.lon);
  rows.push(['UTM' + (u ? ' zone ' + u.zone + u.band + ' (EPSG:' + u.epsg + ')' : ''), 'Metres east and north inside a 6° wide zone.', u ? 'E ' + fmt(u.e) + ' m\nN ' + fmt(u.n) + ' m' : 'Outside UTM (polar)']);
  const k = toUTMK(d.lat, d.lon);
  if (k) rows.push(['UTM-K (EPSG:5179)', "Korea's single national grid, in metres.", 'E ' + fmt(k.e) + ' m\nN ' + fmt(k.n) + ' m']);
  const w = toWebMercator(d.lat, d.lon);
  if (w) rows.push(['Web Mercator (EPSG:3857)', 'The grid behind most online map tiles.', 'X ' + fmt(w.e) + '\nY ' + fmt(w.n)]);
  const tb = $('crs'); tb.textContent = '';
  for (const [a, note, b] of rows) {
    const tr = tb.insertRow(), c = tr.insertCell(), sm = document.createElement('small');
    c.textContent = a; sm.textContent = note; c.append(sm); tr.insertCell().textContent = b;
  }
  $('src').textContent = short(d.name, 40) + (d.area ? ' (' + d.area + ')' : '') + '. ' + ({
    example: 'A sample stop shown until someone adds one.',
    manual: 'Typed in as coordinates, then rounded to 0.01°.',
    osm: 'Found with OpenStreetMap search, then rounded to 0.01° (about 1 km).'
  }[d.src] || 'Rounded to 0.01° (about 1 km).');
}
function renderStops() {
  const ol = $('stops'); ol.textContent = '';
  $('stopH').textContent = S.isExample ? 'Stops · sample' : 'Stops · ' + fmt(S.stops.length) + (S.stops.length > LIST_MAX ? ' · latest ' + LIST_MAX + ' shown' : '');
  const cnt = $('count'); cnt.hidden = S.isExample;
  if (!S.isExample) {
    const n = S.stops.length, ppl = S.people || 0; cnt.textContent = '';
    const b = document.createElement('b'); b.textContent = fmt(n);
    cnt.append(b, n > 1 ? ' places on Santa\'s route so far' : ' place on Santa\'s route so far');
    if (ppl > 0) { const b2 = document.createElement('b'); b2.textContent = fmt(ppl); cnt.append(', added by ', b2, ppl > 1 ? ' people' : ' person'); }
  }
  const lt = $('latest'), last = S.isExample ? null : S.stops[S.stops.length - 1]; lt.hidden = !last;
  if (last) lt.textContent = 'Latest: ' + short(last.name, 24) + (last.area ? ', ' + short(last.area, 28) : '') + ' · ' + ago(last.at);
  $('clear').hidden = !S.stops.some(d => d.saved === false);
  const first = Math.max(0, S.stops.length - LIST_MAX);
  S.stops.forEach((d, i) => {
    d.li = null; if (i < first) return;
    const li = document.createElement('li'), bt = document.createElement('button');
    bt.type = 'button';
    const no = document.createElement('span'); no.className = 'no'; no.textContent = i + 1;
    const mid = document.createElement('span'), nm = document.createElement('b'), ps = document.createElement('small');
    nm.textContent = d.name + (mine.has(d.id) ? ' (you)' : ''); ps.textContent = (d.area ? d.area + ' · ' : '') + llText(d.lat, d.lon);
    if (d.saved === false) { const em = document.createElement('em'); em.textContent = ' · this visit only'; ps.append(em); }
    mid.append(nm, ps);
    const t = document.createElement('span'); t.className = 'num'; t.textContent = hhmm(clock(S.stopSeg[i].t0 + S.stopSeg[i].durS));
    bt.append(no, mid, t); bt.onclick = () => { S.sel = i; renderCRS(); markSel(); };
    li.append(bt); d.li = li; ol.append(li);
  });
  markSel();
}
function markSel() { S.stops.forEach((d, i) => { if (d.li) d.li.classList.toggle('sel', i === S.sel); }); }

function current() {
  const t = Math.max(0, S.simT);
  let i = 0; for (let k = 0; k < S.legs.length; k++) if (t >= S.legs[k].t0) i = k;
  const L = S.legs[i], tau = Math.max(0, Math.min(L.tauMax, (t - L.t0) / L.durS)), f = profile(tau);
  const done = i === S.legs.length - 1 && t >= L.end;
  const drop = L.stop >= 0 && t >= L.t0 + L.durS && t < L.end, dropK = drop ? (t - L.t0 - L.durS) / DROP_S : 0;
  const p = gcPoint(L.a, L.b, L.w, f), ll = xyzToLL(p), brg = gcBearing(p, L.b);
  const k = Math.min(1, tau / 0.06, (1 - tau) / 0.08);
  return { t, i, L, tau, f, g: i + f / L.fmax, p, ll, brg, alt: CRUISE_FT * k * k * (3 - 2 * k), spd: VMAX_KT * speedFactor(tau) * (L.boost || 1), done, drop, dropK, home: L.stop < 0 };
}
function updateUi(c, now) {
  if (now - lastUi < 120) return; lastUi = now;
  const N = S.stops.length, L = c.L, arr = clock(L.t0 + L.durS * L.tauMax);
  if (c.i !== lastLeg) {
    lastLeg = c.i;
    $('depName').textContent = L.from;
    $('destName').textContent = c.home ? BASE_NAME : 'Stop ' + (L.stop + 1) + ' · ' + S.stops[L.stop].name;
    $('depT').textContent = hhmm(clock(L.t0)) + ' · ' + zulu(clock(L.t0));
    $('arrT').textContent = hhmm(arr) + ' · ' + zulu(arr);
    $('hudDist').textContent = N + (N > 1 ? ' stops · ' : ' stop · ') + fmt(S.totalKm) + ' km · ' + fmt(S.totalKm / KT_KMH) + ' NM round trip';
    if (G) G.setLeg(c.i);
  }
  const st = $('status');
  let label = 'Cruise', cls = 'pill';
  if (c.done) { label = 'Back at base'; cls = 'pill done'; }
  else if (!S.live && !S.playing) { label = c.t === 0 ? 'Ready' : 'Paused'; cls = 'pill hold'; }
  else if (c.drop) { label = 'Dropping gifts'; cls = 'pill done'; }
  else if (c.home) label = 'Returning to base';
  else if (c.tau < 0.06) label = 'Climb'; else if (c.tau > 0.92) label = 'Descent';
  st.textContent = label; st.className = cls;
  const rem = L.distKm * (1 - c.f), ttg = Math.max(0, L.t0 + L.durS * L.tauMax - c.t) / (S.live ? LIVE_K : 1);
  $('tAlt').textContent = fmt(Math.round(c.alt / 100) * 100);
  $('tSpd').textContent = fmt(c.spd);
  $('tHdg').textContent = String(Math.round(c.brg.deg) % 360).padStart(3, '0');
  $('tRem').textContent = fmt(rem);
  $('tTtg').textContent = Math.floor(ttg / 3600) + ':' + String(Math.floor(ttg % 3600 / 60)).padStart(2, '0');
  $('tNow').textContent = hhmm(clock(c.t));
  $('tPos').textContent = llText(c.ll.lat, c.ll.lon);
  $('needle').style.transform = 'rotate(' + (Math.min(1, c.spd / VMAX_KT) * 150 - 75).toFixed(0) + 'deg)';
  $('compass').style.transform = 'rotate(' + c.brg.deg.toFixed(0) + 'deg)';
  const eta = $('hudEta'); eta.textContent = c.done ? 'Back at base' : c.drop ? 'Dropping gifts at stop ' + (L.stop + 1) : (c.home ? 'Base ETA ' : 'Stop ' + (L.stop + 1) + ' ETA ') + hhmm(arr) + ' · ';
  if (!c.done && !c.drop) { const em = document.createElement('em'); em.textContent = fmt(rem) + ' km to go'; eta.append(em); }
  $('play').textContent = c.done ? '▶ Fly again' : S.playing ? '❚❚ Pause' : '▶ Play';
  const sv = Math.round(Math.min(1, c.t / S.total) * 1000);
  if (sv !== lastScrub) { if (document.activeElement !== $('scrub')) $('scrub').value = sv; $('scrub').style.setProperty('--p', sv / 10 + '%'); lastScrub = sv; }
  S.stops.forEach((d, i) => { if (d.li) { d.li.classList.toggle('past', c.t >= S.stopSeg[i].end); d.li.classList.toggle('next', i === L.stop); } });
  if (G) { G.block.textContent = ''; const b = document.createElement('b'); b.textContent = 'SNT1225'; G.block.append(b, c.drop ? 'GIFT DROP' : 'FL' + String(Math.round(c.alt / 100)).padStart(3, '0') + ' ' + Math.round(c.spd) + 'kt'); }
}

/* ---------- 3D globe ---------- */
let G = null;
function initGlobe() {
  const canvas = $('globe'), stage = $('stage'), labels = $('labels');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); }
  catch (e) { $('nogl').style.display = 'grid'; return null; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 50);
  const V = (lat, lon, r = 1) => { const a = llToXYZ(lat, lon); return new THREE.Vector3(a[0] * r, a[1] * r, a[2] * r); };
  const VA = (a, r = 1) => new THREE.Vector3(a[0] * r, a[1] * r, a[2] * r);
  const GREEN = 0x4be38a, RED = 0xff5a52, zAxis = new THREE.Vector3(0, 0, 1);
  const flat = (color, opacity, extra) => new THREE.MeshBasicMaterial(Object.assign({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }, extra));

  // ocean and land (land fill is painted once world.json arrives)
  const tex = document.createElement('canvas'); tex.width = 2048; tex.height = 1024;
  const tctx = tex.getContext('2d'); tctx.fillStyle = '#0a1219'; tctx.fillRect(0, 0, 2048, 1024);
  const map = new THREE.CanvasTexture(tex); map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.MeshBasicMaterial({ map })));
  // rim glow: green on the left limb, red on the right
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.13, 64, 48), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    vertexShader: 'varying vec3 n;void main(){n=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec3 n;void main(){float i=pow(.7-dot(n,vec3(0.,0.,1.)),3.);vec3 c=mix(vec3(.29,.89,.54),vec3(1.,.35,.32),smoothstep(-.35,.35,-n.x));gl_FragColor=vec4(c,1.)*i;}'
  })));
  // graticule every 15°
  const gr = [];
  const seg = (a, b) => gr.push(a.x, a.y, a.z, b.x, b.y, b.z);
  for (let lon = -180; lon < 180; lon += 15) for (let lat = -80; lat < 80; lat += 4) seg(V(lat, lon, 1.001), V(lat + 4, lon, 1.001));
  for (let lat = -75; lat <= 75; lat += 15) for (let lon = -180; lon < 180; lon += 4) seg(V(lat, lon, 1.001), V(lat, lon + 4, 1.001));
  const lineSet = (arr, color, opacity) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity })); scene.add(m); return m;
  };
  lineSet(gr, 0x5f7f78, 0.38);

  const ATLAS = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/';
  Promise.all([fetch(ATLAS + 'land-50m.json').then(r => r.json()), fetch(ATLAS + 'countries-110m.json').then(r => r.json())]).then(([land, ctry]) => {
    const W = 2048, H = 1024, coast = [], border = [];
    const L = topojson.feature(land, land.objects.land), geoms = L.features ? L.features.map(f => f.geometry) : [L.geometry];
    tctx.beginPath();
    for (const g of geoms) for (const poly of (g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates])) for (const r of poly) {
      for (let i = 0; i < r.length; i++) {
        const lon = r[i][0], lat = r[i][1], x = (lon + 180) / 360 * W, y = (90 - lat) / 180 * H;
        i ? tctx.lineTo(x, y) : tctx.moveTo(x, y);
        if (i) {
          const plon = r[i - 1][0], plat = r[i - 1][1];
          const seam = (Math.abs(lon) > 179.95 && Math.abs(plon) > 179.95) || (lat < -89.5 && plat < -89.5);
          if (!seam) { const a = V(plat, plon, 1.0016), b = V(lat, lon, 1.0016); coast.push(a.x, a.y, a.z, b.x, b.y, b.z); }
        }
      }
      tctx.closePath();
    }
    tctx.fillStyle = '#1b2731'; tctx.fill('evenodd');
    for (const r of topojson.mesh(ctry, ctry.objects.countries, (a, b) => a !== b).coordinates)
      for (let i = 1; i < r.length; i++) { const a = V(r[i - 1][1], r[i - 1][0], 1.0013), b = V(r[i][1], r[i][0], 1.0013); border.push(a.x, a.y, a.z, b.x, b.y, b.z); }
    map.needsUpdate = true;
    lineSet(border, 0x3a4853, 1); lineSet(coast, 0x8da2ae, 0.85);
  }).catch(() => {});

  const disc = (color, r, opacity) => new THREE.Mesh(new THREE.CircleGeometry(r, 28), flat(color, opacity));
  const ring = (color, r1, r2, opacity = 1) => new THREE.Mesh(new THREE.RingGeometry(r1, r2, 48), flat(color, opacity));
  const lay = (m, v, r) => { m.position.copy(v).setLength(r); m.quaternion.setFromUnitVectors(zAxis, v.clone().normalize()); return m; };
  scene.add(lay(disc(GREEN, 0.007, 1), VA(baseV), 1.0045), lay(ring(GREEN, 0.012, 0.015, 0.8), VA(baseV), 1.004));
  const destPulse = ring(RED, 0.016, 0.019); scene.add(destPulse);

  // Santa marker: sleigh seen from above, nose up
  const ic = document.createElement('canvas'); ic.width = ic.height = 128;
  const c2 = ic.getContext('2d');
  c2.lineCap = 'round'; c2.lineJoin = 'round'; c2.shadowColor = '#ff5a52'; c2.shadowBlur = 6;
  c2.strokeStyle = '#ff5a52'; c2.lineWidth = 2.5; c2.beginPath(); c2.moveTo(64, 20); c2.lineTo(64, 78); c2.stroke();
  c2.fillStyle = '#1a0d0d';
  for (const y of [30, 46, 62]) for (const dx of [-10, 10]) { c2.beginPath(); c2.ellipse(64 + dx, y, 5, 7.5, 0, 0, 7); c2.fill(); c2.stroke(); }
  c2.shadowColor = '#4be38a'; c2.strokeStyle = '#4be38a'; c2.fillStyle = '#0d1a12';
  c2.beginPath(); c2.ellipse(64, 12, 5, 8, 0, 0, 7); c2.fill(); c2.stroke();
  c2.shadowColor = '#ff5a52'; c2.strokeStyle = '#ff5a52'; c2.lineWidth = 3;
  for (const x of [42, 86]) { c2.beginPath(); c2.moveTo(x, 74); c2.lineTo(x, 120); c2.stroke(); }
  c2.fillStyle = 'rgba(120,24,22,.92)'; c2.lineWidth = 3.5;
  c2.beginPath(); c2.moveTo(54, 78); c2.lineTo(74, 78); c2.quadraticCurveTo(82, 78, 82, 86); c2.lineTo(82, 106); c2.quadraticCurveTo(82, 116, 72, 116); c2.lineTo(56, 116); c2.quadraticCurveTo(46, 116, 46, 106); c2.lineTo(46, 86); c2.quadraticCurveTo(46, 78, 54, 78); c2.fill(); c2.stroke();
  const santa = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(ic), transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  santa.renderOrder = 6; scene.add(santa);
  // radar scope under the sleigh
  const radar = new THREE.Group();
  for (const r of [0.45, 0.75, 1.05]) radar.add(ring(GREEN, r - 0.012, r, 0.4));
  const sweep = new THREE.Mesh(new THREE.CircleGeometry(1.05, 24, 0, 0.75), flat(GREEN, 0.15));
  const aft = new THREE.Mesh(new THREE.CircleGeometry(0.75, 24, -2.2, 0.9), flat(RED, 0.14));
  radar.add(sweep, aft); radar.renderOrder = 4; scene.add(radar);

  // gift drop: boxes scatter around the stop while a ring spreads out
  const gifts = new THREE.Group(), giftRing = ring(GREEN, 0.95, 1, 1), giftBoxes = [];
  gifts.add(giftRing);
  for (let k = 0; k < 8; k++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), flat(k % 2 ? GREEN : RED, 1)); giftBoxes.push(m); gifts.add(m); }
  gifts.visible = false; gifts.renderOrder = 7; scene.add(gifts);

  // labels
  const mk = (cls, text) => { const d = document.createElement('div'); d.className = 'lbl ' + cls; d.textContent = text; labels.append(d); return d; };
  const baseLbl = mk('site', 'SANTA BASE'), block = mk('blk', ''), hdgLbl = mk('site', '');
  const win = { a: 0, n: 1 };
  let stopIdx = [];
  let wpLbls = [], wpPts = [], wpObj = null, stopLbls = [], stopPts = [], routeObjs = [], arrows = [], pathLine = null, tube = null, glow = null;
  const alt = f => 1.004 + 0.038 * Math.sin(Math.PI * f);
  // g = leg number + fraction flown within that leg
  const routePt = g => { const k = Math.max(0, Math.min(win.n - 1, Math.floor(g))), L = S.legs[win.a + k], f = Math.max(0, Math.min(1, g - k)) * L.fmax; return VA(gcPoint(L.a, L.b, L.w, f), alt(f)); };
  const basis = (m, p, fw) => { const right = new THREE.Vector3().crossVectors(fw, p); m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, fw, p)); };
  const triGeo = new THREE.BufferGeometry(); triGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, .6, 0, -.45, -.4, 0, .45, -.4, 0], 3));
  const triMat = flat(RED, 0.95), stopDot = flat(RED, 1), stopRing = flat(RED, 0.7);

  function buildRoute() {
    for (const o of routeObjs) { scene.remove(o); if (o.geometry !== triGeo) o.geometry.dispose(); }
    stopLbls.forEach(l => l.remove());
    const ci = current().i; win.a = Math.max(0, ci - WIN); win.n = Math.min(S.legs.length, ci + WIN + 1) - win.a;
    const n = win.n, N = n * LSEG, pts = [];
    for (let i = 0; i <= N; i++) pts.push(routePt(i / LSEG));
    const plan = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: RED, dashSize: 0.016, gapSize: 0.012, transparent: true, opacity: 0.9 }));
    plan.computeLineDistances();
    pathLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: GREEN }));
    class RC extends THREE.Curve { getPoint(t) { return routePt(t * n); } }
    const curve = new RC();
    tube = new THREE.Mesh(new THREE.TubeGeometry(curve, N, 0.0022, 5, false), new THREE.MeshBasicMaterial({ color: GREEN }));
    glow = new THREE.Mesh(new THREE.TubeGeometry(curve, N, 0.006, 5, false), flat(GREEN, 0.16, { blending: THREE.AdditiveBlending, side: THREE.FrontSide }));
    routeObjs = [plan, pathLine, tube, glow];
    arrows = [];
    S.legs.slice(win.a, win.a + win.n).forEach((L, i) => { for (let k = 1; k <= 2; k++) {
      const u = k / 3, f = u * L.fmax, p = gcPoint(L.a, L.b, L.w, f), m = new THREE.Mesh(triGeo, triMat);
      m.position.copy(VA(p, alt(f) + 0.004)); basis(m, VA(p), VA(gcBearing(p, L.b).tangent)); m.userData.g = i + u; m.renderOrder = 5;
      arrows.push(m); routeObjs.push(m);
    } });
    // every stop gets a dot; rings and labels only for the stops on the legs being drawn
    const dots = new THREE.Points(new THREE.BufferGeometry().setFromPoints(S.stops.map(d => V(d.lat, d.lon, 1.0042))), new THREE.PointsMaterial({ color: RED, size: 4, sizeAttenuation: false }));
    routeObjs.push(dots);
    stopIdx = S.legs.slice(win.a, win.a + win.n).filter(L => L.stop >= 0).map(L => L.stop);
    stopPts = stopIdx.map(i => V(S.stops[i].lat, S.stops[i].lon, 1.0045));
    stopPts.forEach(v => { const d = new THREE.Mesh(new THREE.CircleGeometry(0.006, 20), stopDot), r = new THREE.Mesh(new THREE.RingGeometry(0.010, 0.013, 32), stopRing); lay(d, v, 1.0045); lay(r, v, 1.004); routeObjs.push(d, r); });
    routeObjs.forEach(o => scene.add(o));
    stopLbls = stopIdx.map(i => mk('site', (i + 1) + ' ' + short(S.stops[i].name, 16) + (mine.has(S.stops[i].id) ? ' (you)' : '')));
  }
  function setLeg(i) {
    if (wpObj) { scene.remove(wpObj); wpObj.geometry.dispose(); }
    wpLbls.forEach(l => l.remove());
    if (i < win.a || i >= win.a + win.n || (i === win.a + win.n - 1 && i < S.legs.length - 1) || (i === win.a && i > 0)) buildRoute();
    const L = S.legs[i];
    wpPts = L.wps.map(w => routePt(i - win.a + w.f / L.fmax));
    wpObj = new THREE.Points(new THREE.BufferGeometry().setFromPoints(wpPts), new THREE.PointsMaterial({ color: 0xeef4f1, size: 4, sizeAttenuation: false }));
    scene.add(wpObj);
    wpLbls = L.wps.map((w, k) => mk(k % 2 ? 'r' : '', w.name));
    lay(destPulse, VA(L.b), 1.004);
  }

  // camera orbits by latitude, longitude and distance
  const cam = { lat: -40, lon: 115, dist: 3 };
  let W = 1, H = 1, fit = 3, zoomed = false;
  function resize() {
    W = stage.clientWidth || 1; H = stage.clientHeight || 1;
    renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
    const half = Math.atan(Math.tan(camera.fov * D2R / 2) * Math.min(1, camera.aspect));
    fit = 1.12 / Math.sin(half); if (!zoomed) cam.dist = fit * (camera.aspect < 1 ? 0.74 : 0.98);
  }
  new ResizeObserver(resize).observe(stage); resize();
  const zoom = k => { zoomed = true; cam.dist = Math.max(1.12, Math.min(fit * 1.5, cam.dist * k)); };

  const ptr = new Map(); let pinch = 0;
  const unfollow = () => { S.lastInput = performance.now(); if (S.follow) { S.follow = false; $('follow').setAttribute('aria-pressed', 'false'); } };
  canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = 0; });
  canvas.addEventListener('pointermove', e => {
    const p = ptr.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (ptr.size === 1) {
      const k = (cam.dist - 1) * 60 / H;
      cam.lon -= dx * k; cam.lat = Math.max(-85, Math.min(85, cam.lat + dy * k));
      if (Math.abs(dx) + Math.abs(dy) > 0) unfollow();
    } else if (ptr.size === 2) {
      const [a, b] = [...ptr.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoom(pinch / d); pinch = d;
    }
  });
  const up = e => { ptr.delete(e.pointerId); pinch = 0; if (!S.follow) S.lastInput = performance.now(); };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
  $('zin').onclick = () => zoom(0.8); $('zout').onclick = () => zoom(1.25);

  const tmp = new THREE.Vector3(), camN = new THREE.Vector3();
  function putLabel(el, v, dx, dy, show = true) {
    const vis = show && tmp.copy(v).normalize().dot(camN) > 1 / cam.dist + 0.03;
    if (!vis) { el.style.display = 'none'; return; }
    tmp.copy(v).project(camera);
    el.style.display = ''; el.style.transform = 'translate(' + ((tmp.x + 1) / 2 * W + dx).toFixed(1) + 'px,' + ((1 - tmp.y) / 2 * H + dy).toFixed(1) + 'px)';
  }
  const baseP = VA(baseV, 1.004);
  function frame(c, now) {
    // ten seconds after the last drag, swing back to Santa while he is on the move
    if (!S.follow && !ptr.size && !c.done && now - (S.lastInput || 0) > 10000) { S.follow = true; $('follow').setAttribute('aria-pressed', 'true'); }
    if (S.follow) {
      const dl = ((c.ll.lon - cam.lon + 540) % 360) - 180;
      cam.lon += dl * 0.06; cam.lat += (Math.max(-80, Math.min(80, c.ll.lat)) - cam.lat) * 0.06;
    }
    camera.position.copy(V(cam.lat, cam.lon, cam.dist)); camera.lookAt(0, 0, 0); camN.copy(camera.position).normalize();
    const p = VA(c.p), pos = VA(c.p, alt(c.f) + 0.006), fw = VA(c.brg.tangent), sc = Math.max(0.015, 0.031 * (cam.dist - 0.75));
    basis(santa, p, fw); santa.position.copy(pos); santa.scale.setScalar(sc);
    radar.quaternion.copy(santa.quaternion); radar.position.copy(VA(c.p, alt(c.f) + 0.002)); radar.scale.setScalar(sc * 2.4);
    sweep.rotation.z = -(now % 4000) / 4000 * Math.PI * 2;
    const g = Math.max(0, Math.min(win.n, c.g - win.a)), n = Math.round(g * LSEG), as = Math.max(0.008, 0.014 * (cam.dist - 0.75));
    if (tube) { tube.geometry.setDrawRange(0, n * 30); glow.geometry.setDrawRange(0, n * 30); pathLine.geometry.setDrawRange(0, n + 1); }
    for (const a of arrows) { a.visible = a.userData.g <= g; a.scale.setScalar(as); }
    gifts.visible = c.drop;
    if (c.drop) {
      const k = c.dropK, e = 1 - (1 - k) * (1 - k);
      lay(gifts, VA(c.L.b), 1.006); gifts.scale.setScalar(sc * 1.4);
      giftRing.scale.setScalar(0.3 + 2.2 * e); giftRing.material.opacity = 1 - k;
      giftBoxes.forEach((m, j) => { const a = j / giftBoxes.length * Math.PI * 2 + 0.4, r = 0.5 + 1.9 * e; m.position.set(Math.cos(a) * r, Math.sin(a) * r, 0); m.rotation.z = a + k * 3; m.material.opacity = Math.min(1, 2.2 * (1 - k)); });
    }
    const s = 1 + (now % 1800) / 1800 * 1.6; destPulse.scale.setScalar(s); destPulse.material.opacity = 1 - (s - 1) / 1.6;
    putLabel(baseLbl, baseP, 10, -6); putLabel(block, pos, 18, -20);
    hdgLbl.textContent = String(Math.round(c.brg.deg) % 360).padStart(3, '0') + '°'; putLabel(hdgLbl, pos, 18, 18);
    const many = stopLbls.length > 6 && cam.dist > 1.9;
    for (let i = 0; i < stopLbls.length; i++) putLabel(stopLbls[i], stopPts[i], 10, -6, !many || stopIdx[i] === c.L.stop || stopIdx[i] === S.sel);
    for (let i = 0; i < wpLbls.length; i++) putLabel(wpLbls[i], wpPts[i], 8, 4);
    renderer.render(scene, camera);
  }
  return { buildRoute, setLeg, frame, block, cam };
}

/* ---------- shared list of stops, kept on the server ---------- */
const cleanStop = d => {
  const lat = Number(d && d.lat), lon = Number(d && d.lon);
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { id: stopId(lat, lon), lat: r2(lat), lon: r2(lon), name: String(d.name || 'Unnamed place').slice(0, 40), area: String(d.area || '').slice(0, 60), src: String(d.src || ''), at: Number(d.at) || 0 };
};
function takeStops(list, people) {
  if (people > 0) S.people = people;
  shared = (Array.isArray(list) ? list : []).map(cleanStop).filter(Boolean); sharedSeen = true; applyStops();
  if (!$('ask').hidden || $('go').disabled) return;
  const m = myStatus(); if (m) showDone(m);
}
async function loadStops() {
  try { const r = await fetch('/api/stops'); if (r.ok) { const j = await r.json(); takeStops(j.stops, j.people); } } catch (e) {}
}
setInterval(() => { if (!document.hidden) loadStops(); }, 300000);

/* ---------- controls ---------- */
let askedName = false;
const mine = new Set();
try { JSON.parse(localStorage.getItem('santa.mine') || '[]').forEach(id => mine.add(String(id))); } catch (e) {}
const saveMine = () => { try { localStorage.setItem('santa.mine', JSON.stringify([...mine])); } catch (e) {} };
const ago = ms => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
// one line on where the visitor's own stop stands: done, next, or how many are ahead
function myStatus() {
  const i = S.stops.findIndex(d => mine.has(d.id)); if (i < 0 || !S.live) return '';
  const seg = S.stopSeg[i], t = current().t, at = hhmm(clock(seg.t0 + seg.durS));
  if (t >= seg.end) return 'Santa dropped the gift for ' + S.stops[i].name + ' at ' + at + '.';
  const ahead = S.stops.filter((d, k) => k < i && t < S.stopSeg[k].end).length, mins = Math.max(1, Math.round((seg.t0 + seg.durS - t) / LIVE_K / 60));
  return 'Santa reaches ' + S.stops[i].name + ' around ' + at + ', in about ' + mins + ' min' + (ahead ? ', after ' + ahead + (ahead > 1 ? ' other stops.' : ' other stop.') : '.');
}
function showDone(text) { $('doneTxt').textContent = text; $('done').hidden = !text; }
const ERR = {
  empty: 'Type your city or neighborhood, for example Brooklyn or Seoul.',
  notfound: 'Santa could not find that place. Try just the city name.',
  lookup: 'The address search did not answer. Try again in a moment.',
  slow: 'Too many tries in a minute. Wait a little and try again.',
  limit: 'You have added 5 stops, which is the most one visitor can add.',
  full: 'The route is full, so no more stops can be added.',
  server: 'Saving failed on the server. Try again in a moment.'
};
$('addrForm').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('addr').value.trim(), msg = $('geoMsg'), err = t => { msg.className = 'err'; msg.textContent = t; };
  if (!q) return err(ERR.empty);
  // nudge once for a name; pressing the button again goes ahead without one
  if (!$('who').value.trim() && !askedName) { askedName = true; $('who').focus(); msg.className = ''; msg.textContent = 'Who is the gift for? Add a name for the tag, or press the button again to skip.'; return; }
  // Santa's question comes first; only a yes gets a stop, and the answer is not saved
  $('go').disabled = true; msg.className = ''; msg.textContent = '';
  $('ask').hidden = false; $('askYes').focus();
  const good = await new Promise(done => { $('askYes').onclick = () => done(true); $('askNo').onclick = () => done(false); });
  $('ask').hidden = true;
  if (!good) { $('go').disabled = false; return err('No gift this year. Santa only stops for the nice list, so be good and try again.'); }
  msg.textContent = 'Finding coordinates…';
  let r = null, j = null;
  try { r = await fetch('/api/stops', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: q, name: $('who').value.trim().slice(0, 24) }) }); j = await r.json(); } catch (x) {}
  $('go').disabled = false;
  if (!r || !j) return err('Could not reach the server. Check your connection and try again.');
  if (r.status === 409) {
    takeStops(j.stops, j.people);
    const k = Math.max(0, Math.min(S.stops.length - 1, j.index)); S.sel = k; renderCRS(); markSel();
    return err('Already on the route as stop ' + (k + 1) + ' (' + short(S.stops[k].name, 24) + '). Each place is tracked once.');
  }
  if (!r.ok) return err(ERR[j.error] || ERR.server);
  setMode(true);
  S.follow = true; $('follow').setAttribute('aria-pressed', 'true');
  takeStops(j.stops, j.people);
  $('addr').value = ''; $('who').value = '';
  mine.add(j.stop.id); saveMine(); renderStops(); if (G) G.buildRoute(); lastLeg = -1;
  msg.className = ''; msg.textContent = '';
  showDone('You are on the nice list. ' + myStatus());
});
function setMode(live) {
  S.live = live; $('flight').classList.toggle('live', live);
  $('mode').textContent = live ? 'Watch a replay' : 'Back to live';
  $('tNowL').textContent = live ? 'Time now' : 'Sim clock';
  if (!live) { S.simT = 0; S.dep = Date.now(); S.playing = true; }
  rebuild();
}
$('mode').onclick = () => setMode(!S.live);
$('play').onclick = () => { if (S.simT >= S.total) restart(); else S.playing = !S.playing; lastUi = 0; };
$('restart').onclick = restart;
$('scrub').addEventListener('input', e => { S.simT = e.target.value / 1000 * S.total; if (S.simT < S.total) $('toast').style.display = 'none'; lastUi = 0; });
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
  S.mul = +b.dataset.mul;
  document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
});
const SHARE_URL = location.origin + '/';
$('shareUrl').textContent = SHARE_URL;
async function shareRoute(out) {
  const n = S.stops.filter(d => d.saved).length, me = S.stops.some(d => mine.has(d.id));
  const text = (me ? 'Santa is flying to me right now. ' : 'Santa is live on radar' + (n ? ' with ' + n + (n > 1 ? ' stops' : ' stop') : '') + '. ') + 'Add your city and watch him come to you:';
  try { if (navigator.share) { await navigator.share({ title: 'Santa Flight Tracker', text, url: SHARE_URL }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  let ok = false;
  try { await navigator.clipboard.writeText(text + ' ' + SHARE_URL); ok = true; } catch (e) {}
  out.textContent = ok ? 'Link copied with a short message.' : 'Copying is blocked here. Select the link in the Stops section and copy it.';
}
$('shareBtn').onclick = () => shareRoute($('shareMsg'));
$('doneShare').onclick = () => shareRoute($('doneTxt'));
$('follow').onclick = () => { S.lastInput = performance.now(); S.follow = !S.follow; $('follow').setAttribute('aria-pressed', String(S.follow)); };
$('fold').onclick = () => { const m = $('panel').classList.toggle('min'); $('fold').textContent = m ? 'Show' : 'Hide'; $('fold').setAttribute('aria-expanded', String(!m)); };

let prev = 0, arrived = false, lastDrop = -1;
function loop(now) {
  const dt = Math.min(0.1, (now - prev) / 1000 || 0); prev = now;
  if (S.live) S.simT = (Date.now() - S.epoch) / 1000 * LIVE_K;
  else if (S.playing && S.simT < S.total) {
    const rate = current().drop ? Math.max(DROP_S / 4, Math.min(DROP_S / 2.5, S.mul)) : S.mul;
    S.simT = Math.min(S.total, S.simT + dt * rate);
  }
  const c = current();
  const dropKey = c.drop ? c.L.stop : -1;
  if (dropKey !== lastDrop) {
    lastDrop = dropKey; const t = $('toast');
    if (c.drop) { t.textContent = 'Gift drop at stop ' + (c.L.stop + 1) + ' · ' + S.stops[c.L.stop].name; t.style.display = 'block'; }
    else if (!c.done) t.style.display = 'none';
  }
  if (c.done && !arrived) { const t = $('toast'); t.textContent = 'All ' + S.stops.length + (S.stops.length > 1 ? ' stops' : ' stop') + ' delivered. Santa is back at base' + (S.live ? ', waiting for the next stop.' : '.'); t.style.display = 'block'; if (!S.live) S.playing = false; }
  arrived = c.done;
  updateUi(c, now);
  if (G) G.frame(c, now);
  requestAnimationFrame(loop);
}

function start() {
  G = window.THREE ? initGlobe() : ($('nogl').style.display = 'grid', null);
  applyStops();
  requestAnimationFrame(loop);
  loadStops();
}
start();
