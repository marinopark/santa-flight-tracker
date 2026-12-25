// Shared list of Santa's stops. One tiny blob per stop; all data lives in the blob's path.
const { put, list } = require('@vercel/blob');
const crypto = require('crypto');

const MAX_TOTAL = 5000,   // safety ceiling for the free storage tier, not a product limit
   MAX_PER_VISITOR = 5, DUP_KM = 1, EARTH_KM = 6371.0088, D2R = Math.PI / 180;
const hits = new Map();   // per-instance rate limit: address lookups per IP

const r2 = v => Math.round(v * 100) / 100;
const stopId = (lat, lon) => 'c' + Math.round(lat * 100) + '_' + Math.round(lon * 100);
function km(a, b) {
  const s = Math.sin((b.lat - a.lat) * D2R / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin((b.lon - a.lon) * D2R / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}
function parsePath(p) {
  const m = /^stops\/c(-?\d+)_(-?\d+)\/(\d+)~([A-Za-z0-9_-]+)$/.exec(p);
  if (!m) return null;
  try {
    const meta = JSON.parse(Buffer.from(m[4], 'base64url').toString('utf8'));
    const lat = +m[1] / 100, lon = +m[2] / 100;
    return { id: stopId(lat, lon), lat, lon, at: +m[3], name: String(meta.n || '').slice(0, 40), area: String(meta.a || '').slice(0, 60), src: String(meta.s || ''), h: String(meta.h || '') };
  } catch (e) { return null; }
}
async function readAll() {
  const out = []; let cursor;
  do {
    const r = await list({ prefix: 'stops/', limit: 1000, cursor });
    for (const b of r.blobs) { const s = parsePath(b.pathname); if (s) out.push(s); }
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => a.at - b.at);
}
const pub = s => ({ id: s.id, lat: s.lat, lon: s.lon, at: s.at, name: s.name, area: s.area, src: s.src });
const people = (list, extra) => new Set(list.map(s => s.h).concat(extra || []).filter(Boolean)).size;
const cleanName = s => String(s || '').normalize('NFC').replace(/[^\p{L}\p{N} .\-_'!&]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24);

async function nominatim(q) {
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&accept-language=en&q=' + encodeURIComponent(q);
  const r = await fetch(url, { headers: { 'User-Agent': 'santa-flight-tracker/1.0 (hobby Christmas project on Vercel)' } });
  if (!r.ok) throw new Error('lookup ' + r.status);
  const j = await r.json();
  if (!Array.isArray(j) || !j.length) return null;
  const a = j[0].address || {};
  const parts = [a.borough || a.city_district || a.suburb || a.town || a.village || a.municipality, a.city || a.county || a.province || a.state, a.country].filter(Boolean);
  const area = [...new Set(parts)].slice(0, 2).join(', ');
  return { lat: +j[0].lat, lon: +j[0].lon, area: area || String(j[0].name || '').slice(0, 40) };
}
async function geocode(q) {
  const m = q.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) return { lat: +m[1], lon: +m[2], area: '', src: 'manual' };
  const tokens = q.split(/\s+/);
  for (let cut = 0; cut <= 2 && tokens.length - cut >= 1; cut++) {
    if (cut && tokens.length - cut < 2) break;
    const r = await nominatim(tokens.slice(0, tokens.length - cut).join(' '));
    if (r && isFinite(r.lat) && isFinite(r.lon)) return Object.assign(r, { src: 'osm' });
  }
  return null;
}

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') {
      const stops = await readAll();
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
      return res.status(200).json({ stops: stops.map(pub), people: people(stops) });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

    const body0 = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown', now = Date.now();
    const mine = (hits.get(ip) || []).filter(t => now - t < 60000);
    if (body0.website) return res.status(400).json({ error: 'empty' });   // honeypot field, hidden from people
    if (mine.length >= 4) return res.status(429).json({ error: 'slow' });
    mine.push(now); hits.set(ip, mine);

    const body = body0;
    const who = crypto.createHash('sha256').update(ip + '|' + (process.env.BLOB_READ_WRITE_TOKEN || '')).digest('hex').slice(0, 10);
    const address = String(body.address || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!address) return res.status(400).json({ error: 'empty' });

    let g;
    try { g = await geocode(address); } catch (e) { return res.status(502).json({ error: 'lookup' }); }
    if (!g) return res.status(404).json({ error: 'notfound' });

    const lat = r2(g.lat), lon = r2(g.lon), id = stopId(lat, lon);
    const stops = await readAll();
    const dup = stops.findIndex(s => s.id === id || km(s, { lat, lon }) < DUP_KM);
    if (dup >= 0) return res.status(409).json({ error: 'duplicate', index: dup, stops: stops.map(pub), people: people(stops) });
    if (stops.filter(s => s.h === who).length >= MAX_PER_VISITOR) return res.status(429).json({ error: 'limit' });
    if (stops.length >= MAX_TOTAL) return res.status(507).json({ error: 'full' });

    const name = cleanName(body.name) || g.area || ('Point ' + lat.toFixed(2) + ', ' + lon.toFixed(2));
    const area = cleanName(body.name) ? g.area : '';
    const meta = Buffer.from(JSON.stringify({ n: name, a: area, s: g.src, h: who }), 'utf8').toString('base64url');
    await put('stops/' + id + '/' + now + '~' + meta, '1', { access: 'public', addRandomSuffix: false, contentType: 'text/plain' });
    const stop = { id, lat, lon, at: now, name, area, src: g.src };
    return res.status(200).json({ stop, stops: stops.map(pub).concat(stop), people: people(stops, who) });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server' });
  }
};
