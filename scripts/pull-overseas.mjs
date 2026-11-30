/**
 * Local puller: download data/overseas.json from GitHub raw and POST each batch
 * to freebie-radar /api/ingest.
 *
 * Env:
 *   OVERSEAS_URL   raw.githubusercontent.com URL (required)
 *   RADAR_URL      default http://127.0.0.1:8788
 *   INGEST_TOKEN   required
 *   OVERSEAS_SOURCE_ID default rss-overseas
 */
const url = process.env.OVERSEAS_URL;
const radar = (process.env.RADAR_URL || 'http://127.0.0.1:8788').replace(/\/+$/u, '');
const token = process.env.INGEST_TOKEN;
const fallbackSource = process.env.OVERSEAS_SOURCE_ID || 'rss-overseas';

if (!url) {
  console.error('OVERSEAS_URL is required');
  process.exit(2);
}
if (!token) {
  console.error('INGEST_TOKEN is required');
  process.exit(2);
}

async function fetchPayload() {
  const res = await fetch(url, {
    headers: { 'user-agent': 'freebie-radar-overseas-puller/0.1', 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  return res.json();
}

async function ingest(batch) {
  const res = await fetch(`${radar}/api/ingest`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      sourceId: batch.sourceId || fallbackSource,
      items: batch.items,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`ingest HTTP ${res.status}: ${body.slice(0, 300)}`);
  return JSON.parse(body);
}

const payload = await fetchPayload();
let total = 0;
for (const batch of payload.batches || []) {
  if (!Array.isArray(batch.items) || batch.items.length === 0) continue;
  const result = await ingest(batch);
  total += result.received || batch.items.length;
  console.log(`[ingest] ${batch.sourceId || fallbackSource}: received=${result.received} inserted=${result.inserted} skipped=${result.skipped}`);
}
console.log(`[done] generatedAt=${payload.generatedAt || 'unknown'} items=${total}`);
