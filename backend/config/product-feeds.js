/**
 * ============================================================
 * FashionToWorld — Product Feed Sources (EDIT THIS)
 * ============================================================
 * Each feed declares which PARSER format to use, so you can mix
 * aggregators (Admitad, Awin, CJ, Rakuten...) in one site.
 *
 * Formats available:
 *   'admitad-yml'  → Admitad XML feeds (just url + advertiser)
 *   'generic-csv'  → Awin/CJ/Rakuten CSV feeds (also needs `columns`)
 *
 * RECOMMENDED: set feeds via the PRODUCT_FEEDS env var (keeps your
 * affiliate codes out of the code). Format for env (semicolon-
 * separated feeds, pipe-separated fields):
 *
 *   network|advertiser|format|url
 *
 * e.g.  admitad|Symbol Fashion|admitad-yml|https://export.admitad.com/...;admitad|Italo|admitad-yml|https://export.admitad.com/...
 *
 * CSV feeds (Awin etc.) need column mapping, which is easier to set
 * in the HARDCODED list below than in an env var.
 * ============================================================
 */

const AWIN_COLUMNS = {
  id: 'aw_product_id', name: 'product_name', description: 'description', brand: 'brand_name',
  price: 'search_price', price_old: 'product_price_old', currency: 'currency',
  image_url: 'merchant_image_url', image_url_alt: 'aw_image_url', url: 'aw_deep_link', category: 'merchant_category',
  color: 'colour', advertiser: 'merchant_name',
};

// Default column map for Google-Shopping-style CSV feeds (TradeTracker and
// Commission Factory can both export in this layout). If your exported headers
// differ, add the feed to HARDCODED with its own `columns` map instead.
const GOOGLE_CSV_COLUMNS = {
  id: 'id', name: 'title', description: 'description', brand: 'brand',
  price: 'price', price_old: 'sale_price', currency: 'currency',
  image_url: 'image_link', url: 'link', category: 'product_type',
  color: 'color', size: 'size', advertiser: 'brand',
};

// Parse an optional regions field: "IN" or "IN+AE" / "IN,AE" → ['IN','AE'].
// Empty/absent → [] meaning GLOBAL (shown to every visitor).
function parseRegions(s) {
  if (!s) return [];
  return String(s).split(/[,+]/).map(x => x.trim().toUpperCase()).filter(Boolean);
}

// Pick a parser format from a loose hint (so India feeds can say csv/xml/google).
function pickFormat(hint, network) {
  const h = (hint || '').toLowerCase();
  if (h === 'csv' || h === 'generic-csv') return 'generic-csv';
  if (h === 'google' || h === 'google-xml' || h === 'xml') return 'google-xml';
  if (h === 'admitad' || h === 'admitad-yml' || h === 'yml') return 'admitad-yml';
  if ((network || '').toLowerCase() === 'awin') return 'generic-csv';
  return h || 'admitad-yml';
}

function fromEnv() {
  const raw = process.env.PRODUCT_FEEDS;
  if (!raw) return [];
  return raw.split(';').map(entry => {
    const parts = entry.split('|').map(s => s.trim());
    // 5-field: network|advertiser|format|url|regions  (regions optional)
    // 4-field: network|advertiser|format|url
    // 2-field (legacy): advertiser|url
    if (parts.length >= 4) {
      const [network, advertiser, format, url, regions] = parts;
      const feed = { network, advertiser, format: format || 'admitad-yml', url, regions: parseRegions(regions) };
      if ((network || '').toLowerCase() === 'awin') { feed.format = 'generic-csv'; feed.columns = AWIN_COLUMNS; feed.delimiter = ','; }
      return feed;
    }
    const [advertiser, url] = parts;
    return { network: 'admitad', advertiser, format: 'admitad-yml', url, regions: [] };
  }).filter(f => f.url);
}

// India product feeds — one env var for every India-scoped feed regardless of
// network (TradeTracker, Commission Factory, Admitad/Myntra...). Each entry:
//   network|advertiser|format|url      (format: csv | google | admitad)
// separated by ';'. Every product from these is tagged regions=['IN'], so it
// shows to India visitors and is hidden from everyone else. CSV feeds use the
// generic Google-Shopping column names by default (override in HARDCODED if yours differ).
function indiaFromEnv() {
  const raw = process.env.INDIA_FEEDS;
  if (!raw) return [];
  return raw.split(';').map(s => s.trim()).filter(Boolean).map(entry => {
    const parts = entry.split('|').map(s => s.trim());
    const [network, advertiser, format, url] = parts;
    const fmt = pickFormat(format, network);
    const feed = { network: network || 'tradetracker', advertiser: advertiser || 'India Store', format: fmt, url, regions: ['IN'] };
    if (fmt === 'generic-csv') { feed.columns = GOOGLE_CSV_COLUMNS; feed.delimiter = feed.delimiter || ','; }
    return feed;
  }).filter(f => f.url);
}

// Combined Awin fashion feeds (multi-merchant CSV). These URLs embed a live
// Awin API key, so they live in the droplet .env (NOT in this public repo).
// Add ONE OR MORE feeds, separated by ';' (Awin URLs never contain ';'):
//   AWIN_FASHION_FEED_URL=https://productdata.awin.com/...feed1...;https://productdata.awin.com/...feed2...
// Each row carries its own merchant_name, so 'advertiser' below is only a
// fallback label — real store names come from the feed per-product.
function awinFromEnv() {
  const raw = process.env.AWIN_FASHION_FEED_URL;
  if (!raw) return [];
  return raw.split(';').map(s => s.trim()).filter(Boolean).map((url, i) => ({
    network: 'awin',
    advertiser: 'Awin Fashion' + (i ? ' ' + (i + 1) : ''),
    format: 'generic-csv',
    columns: AWIN_COLUMNS,
    delimiter: ',',
    url,
  }));
}

// Hardcoded feeds (use for CSV feeds that need column mapping)
const HARDCODED = [
  // --- Admitad (XML) example ---
  // { network: 'admitad', advertiser: 'Symbol Fashion', format: 'admitad-yml',
  //   url: 'https://export.admitad.com/.../export_adv_products/?user=...&code=...&format=xml' },

  // --- Awin (CSV) example — fill columns to match Awin's feed header ---
  // { network: 'awin', advertiser: 'Some Brand', format: 'generic-csv',
  //   url: 'https://productdata.awin.com/datafeed/download/...csv',
  //   columns: {
  //     id: 'aw_product_id', name: 'product_name', brand: 'brand_name',
  //     price: 'search_price', price_old: 'rrp_price', currency: 'currency',
  //     image_url: 'merchant_image_url', url: 'aw_deep_link',
  //     category: 'merchant_category', description: 'description',
  //   } },

  // --- CJ / Rakuten (CSV) — same pattern, different column names ---
];

function getFeeds() {
  const env = fromEnv();
  // Ensure every feed carries a `regions` array (default [] = global).
  const withRegions = f => ({ regions: [], ...f });
  return [...env, ...awinFromEnv(), ...admitadFromEnv(), ...indiaFromEnv(), ...HARDCODED].map(withRegions);
}

// Extra Admitad feeds added via env (avoids editing the long PRODUCT_FEEDS line).
// Format: ADMITAD_EXTRA_FEEDS=Alibaba|https://export.admitad.com/...;AliExpress|https://...
// Each entry is "Store Name|feed_url"; separate multiple feeds with ';'.
function admitadFromEnv() {
  const raw = process.env.ADMITAD_EXTRA_FEEDS;
  if (!raw) return [];
  return raw.split(';').map(s => s.trim()).filter(Boolean).map(entry => {
    const idx = entry.indexOf('|');
    const advertiser = idx > 0 ? entry.slice(0, idx).trim() : 'Admitad Feed';
    const url = (idx > 0 ? entry.slice(idx + 1) : entry).trim();
    return { network: 'admitad', advertiser, format: 'google-xml', url };
  }).filter(f => f.url);
}

module.exports = { getFeeds };
