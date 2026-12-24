# Santa Flight Tracker

A make-believe Santa tracker on a 3D globe: https://santa-flight-tracker.vercel.app

- `public/` — the page (`index.html`, `app.js`, `geo.js`), preview image, robots and sitemap
- `api/stops.js` — shared list of stops (Vercel Blob) and address lookup (OpenStreetMap Nominatim)

Deployed on Vercel. Needs a Blob store connected to the project (`BLOB_READ_WRITE_TOKEN`).
