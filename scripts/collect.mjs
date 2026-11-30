/**
 * Overseas feed collector. Runs in GitHub Actions (or locally) and writes
 * data/overseas.json. The local radar pulls that file and POSTs it to /api/ingest.
 *
 * No server, no proxy, no inbound connection.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'data', 'overseas.json');
const STATUS = join(ROOT, 'data', 'status.json');
const PROBE = process.argv.includes('--probe');
const SOURCE_ID = process.env.OVERSEAS_SOURCE_ID || 'rss-overseas';
const LIMIT = 40;
const UA = 'freebie-radar-overseas/0.1 (+https://github.com/BinaryBOOMErCattttt/reebie-radar-overseasseek)';

const sources = [
  { id: 'ozbargain', name: 'Ozbargain', type: 'rss', url: 'https://www.ozbargain.com.au/feed', kindHint: 'deal', categoryHint: 'goods' },
  { id: 'lowendtalk', name: 'LowEndTalk Offers', type: 'rss', url: 'https://lowendtalk.com/categories/offers/feed.rss', kindHint: 'deal', categoryHint: 'vps' },
  { id: 'freestufftimes', name: 'FreeStuffTimes', type: 'rss', url: 'https://www.freestufftimes.com/feed', kindHint: 'freebie', categoryHint: 'other' },
  { id: 'slickdeals-free', name: 'Slickdeals Free', type: 'rss', url: 'https://slickdeals.net/newsearch.php?rss=1&searcharea=deals&searchin=first&q=free', kindHint: 'deal', categoryHint: 'goods' },
  { id: 'reddit-freebies', name: 'Reddit r/freebies', type: 'rss', url: 'https://www.reddit.com/r/freebies/new/.rss', kindHint: 'freebie', categoryHint: 'other' },
  { id: 'gamerpower', name: 'GamerPower', type: 'json', url: 'https://www.gamerpower.com/api/giveaways?platform=pc', kindHint: 'freebie', categoryHint: 'game' },
];

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, '$1')
    .replace(/&#x([0-9a-f]+);/giu, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&nbsp;/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;|&apos;/gu, "'");
}

function stripTags(value) {
  return decodeEntities(String(value ?? '').replace(/<[^>]+>/gu, ' ')).replace(/\s+/gu, ' ').trim();
}

function tag(block, names) {
  for (const name of names) {
    const re = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'iu');
    const match = re.exec(block);
    if (match) return stripTags(match[1]);
  }
  return '';
}

function parseRss(xml, source) {
  const blocks = [...String(xml).matchAll(/<item\b[\s\S]*?<\/item>/giu)].map((m) => m[0]);
  const out = [];
  for (const block of blocks) {
    const title = tag(block, ['title']);
    let url = tag(block, ['link', 'guid']);
    if (!url) {
      const href = /<link\b[^>]*href=["']([^"']+)["']/iu.exec(block);
      if (href) url = href[1];
    }
    if (!title || !/^https?:\/\//iu.test(url)) continue;
    const summary = tag(block, ['description', 'summary', 'content']);
    const published = tag(block, ['pubDate', 'published', 'updated', 'dc:date']);
    out.push({
      externalId: url,
      url,
      title: title.slice(0, 300),
      summary: summary.slice(0, 1200) || null,
      publishedAt: published || null,
      kindHint: source.kindHint,
      categoryHint: source.categoryHint,
      raw: { source: source.id },
    });
  }
  return out;
}

function parseGamerPower(json, source) {
  const rows = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
  return rows.map((row) => ({
    externalId: String(row.open_giveaway || row.open_giveaway_url || row.title || ''),
    url: String(row.open_giveaway || row.open_giveaway_url || ''),
    title: String(row.title || '').slice(0, 300),
    summary: String(row.description || '').replace(/\s+/gu, ' ').slice(0, 1200) || null,
    publishedAt: row.published_date || null,
    kindHint: source.kindHint,
    categoryHint: source.categoryHint,
    imageUrl: row.image || row.thumbnail || null,
    raw: { source: source.id, worth: row.worth, platforms: row.platforms },
  })).filter((item) => item.title && /^https?:\/\//iu.test(item.url));
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/rss+xml, application/json, text/xml, */*' },
    signal: AbortSignal.timeout(25_000),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { text: await res.text(), type: res.headers.get('content-type') || '' };
}

async function run() {
  const batches = [];
  const status = [];
  for (const source of sources) {
    const started = Date.now();
    try {
      const { text, type } = await fetchText(source.url);
      const items = source.type === 'json' || type.includes('json')
        ? parseGamerPower(JSON.parse(text), source)
        : parseRss(text, source);
      const unique = [];
      const seen = new Set();
      for (const item of items) {
        if (seen.has(item.url)) continue;
        seen.add(item.url);
        unique.push(item);
        if (unique.length >= LIMIT) break;
      }
      batches.push({ sourceId: SOURCE_ID, items: unique });
      status.push({ source: source.id, name: source.name, ok: true, count: unique.length, ms: Date.now() - started });
      console.log(`[ok] ${source.id}: ${unique.length} item(s)`);
    } catch (error) {
      status.push({ source: source.id, name: source.name, ok: false, count: 0, ms: Date.now() - started, error: error.message });
      console.log(`[skip] ${source.id}: ${error.message}`);
    }
  }
  const payload = {
    generatedAt: new Date().toISOString(),
    sourceId: SOURCE_ID,
    batches,
  };
  if (PROBE) {
    console.log(JSON.stringify(status, null, 2));
    return;
  }
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(payload, null, 2), 'utf8');
  await writeFile(STATUS, JSON.stringify({ generatedAt: payload.generatedAt, sources: status }, null, 2), 'utf8');
  const total = batches.reduce((n, batch) => n + batch.items.length, 0);
  console.log(`wrote ${OUT} (${total} items)`);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
