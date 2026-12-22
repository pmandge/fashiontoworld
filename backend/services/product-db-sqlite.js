/**
 * SQLite implementation (fallback / small-scale / testing).
 * Async API to match the Postgres implementation.
 */
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'products.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY, name TEXT, description TEXT, brand TEXT, brand_logo TEXT,
    advertiser TEXT, price REAL, price_old REAL, currency TEXT,
    image_url TEXT, images TEXT, url TEXT,
    category TEXT, subcategory TEXT, feed_category TEXT,
    gender TEXT, color TEXT, size TEXT, material TEXT,
    on_sale INTEGER, network TEXT, regions TEXT DEFAULT '', updated_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_cat ON products(category);
  CREATE INDEX IF NOT EXISTS idx_sub ON products(subcategory);
  CREATE INDEX IF NOT EXISTS idx_gender ON products(gender);
  CREATE INDEX IF NOT EXISTS idx_brand ON products(brand);
  CREATE INDEX IF NOT EXISTS idx_sale ON products(on_sale);
  CREATE INDEX IF NOT EXISTS idx_upd ON products(updated_at);
`);

// Migration: add `regions` to tables created before geo filtering existed.
try { db.exec("ALTER TABLE products ADD COLUMN regions TEXT DEFAULT ''"); } catch (e) { /* column already exists */ }

const upsert = db.prepare(`
  INSERT INTO products (id,name,description,brand,brand_logo,advertiser,price,price_old,currency,
    image_url,images,url,category,subcategory,feed_category,gender,color,size,material,on_sale,network,regions,updated_at)
  VALUES (@id,@name,@description,@brand,@brand_logo,@advertiser,@price,@price_old,@currency,
    @image_url,@images,@url,@category,@subcategory,@feed_category,@gender,@color,@size,@material,@on_sale,@network,@regions,@updated_at)
  ON CONFLICT(id) DO UPDATE SET
    name=@name,price=@price,price_old=@price_old,image_url=@image_url,images=@images,url=@url,
    category=@category,subcategory=@subcategory,brand_logo=@brand_logo,on_sale=@on_sale,regions=@regions,updated_at=@updated_at
`);

async function init() { /* tables already created above */ }

async function upsertMany(products, runStamp) {
  const tx = db.transaction((items) => {
    for (const p of items) upsert.run({
      id: p.id, name: p.name, description: p.description || '', brand: p.brand || '',
      brand_logo: p.brand_logo || '', advertiser: p.advertiser_name || '', price: p.price || 0,
      price_old: p.price_old, currency: p.currency || 'EUR', image_url: p.image_url || '',
      images: JSON.stringify(p.images || []), url: p.url || '', category: p.category || 'women',
      subcategory: p.subcategory || '', feed_category: p.feed_category || '', gender: p.gender || 'unisex',
      color: p.color || '', size: p.size || '', material: p.material || '', on_sale: p.on_sale ? 1 : 0,
      network: p.network || 'admitad', regions: p.regions || '', updated_at: runStamp,
    });
  });
  tx(products);
}

async function pruneOld(runStamp) {
  return db.prepare('DELETE FROM products WHERE updated_at < ?').run(runStamp).changes;
}

// Regions a visitor from `region` is forced to see ONLY their own country's
// products for (global catalogue hidden). Set env REGION_STRICT="IN" to make
// India visitors see India-only products once India feeds are populated.
// Default (unset) = India-FIRST: India visitors see India products + global.
const STRICT_REGIONS = (process.env.REGION_STRICT || '').toUpperCase().split(',').map(s => s.trim()).filter(Boolean);

async function query({ category, subcategory, gender, brand, advertiser, color, size, onSale, minprice, maxprice, q, sort, region, limit = 24, page = 1 } = {}) {
  const where = []; const params = {};
  // Geo filter: products whose `regions` is empty are GLOBAL (everyone sees them);
  // a product tagged e.g. 'IN' is shown only to IN visitors. In strict mode a
  // visitor from a strict region sees ONLY their region's products.
  const R = (region || '').toUpperCase();
  if (R) {
    if (STRICT_REGIONS.includes(R)) {
      where.push("(',' || regions || ',') LIKE @regmatch"); params.regmatch = `%,${R},%`;
    } else {
      where.push("(regions IS NULL OR regions = '' OR (',' || regions || ',') LIKE @regmatch)"); params.regmatch = `%,${R},%`;
    }
  } else {
    // No region context: hide region-exclusive products from the global view.
    where.push("(regions IS NULL OR regions = '')");
  }
  if (category)    { where.push('category = @category'); params.category = category; }
  if (subcategory) { where.push('subcategory = @subcategory'); params.subcategory = subcategory; }
  if (gender)      { where.push('gender = @gender'); params.gender = gender; }
  if (brand)       {
    const bs = String(brand).split(',').map(s => s.trim()).filter(Boolean);
    if (bs.length) { where.push('brand IN (' + bs.map((_, k) => '@b' + k).join(',') + ')'); bs.forEach((b, k) => { params['b' + k] = b; }); }
  }
  if (advertiser)  { where.push('advertiser LIKE @advertiser'); params.advertiser = `%${advertiser}%`; }
  if (color)       { const cs=String(color).split(',').map(s=>s.trim()).filter(Boolean); if(cs.length){ where.push('color IN ('+cs.map((_,k)=>'@c'+k).join(',')+')'); cs.forEach((c,k)=>{params['c'+k]=c;}); } }
  if (size)        { const ss=String(size).split(',').map(s=>s.trim()).filter(Boolean); if(ss.length){ where.push('size IN ('+ss.map((_,k)=>'@s'+k).join(',')+')'); ss.forEach((s,k)=>{params['s'+k]=s;}); } }
  if (onSale)      { where.push('on_sale = 1'); }
  if (minprice != null) { where.push('price >= @minprice'); params.minprice = minprice; }
  if (maxprice != null) { where.push('price <= @maxprice'); params.maxprice = maxprice; }
  if (q)           { where.push('(name LIKE @q OR brand LIKE @q)'); params.q = `%${q}%`; }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  let order = 'updated_at DESC';
  if (sort === 'price_asc') order = 'price ASC';
  else if (sort === 'price_desc') order = 'price DESC';
  else if (sort === 'sale') order = 'on_sale DESC, price ASC';
  else if (sort === 'discount') order = 'on_sale DESC, updated_at DESC';
  const lim = Math.min(parseInt(limit) || 24, 100);
  const off = ((parseInt(page) || 1) - 1) * lim;
  const total = db.prepare(`SELECT COUNT(*) n FROM products ${w}`).get(params).n;
  const rows = db.prepare(`SELECT * FROM products ${w} ORDER BY ${order} LIMIT ${lim} OFFSET ${off}`).all(params);
  return { total, page: parseInt(page) || 1, products: rows.map(r => ({ ...r, images: safe(r.images), on_sale: !!r.on_sale })) };
}

async function distinctBrands() {
  return db.prepare("SELECT DISTINCT brand FROM products WHERE brand <> '' ORDER BY brand").all().map(r => r.brand);
}
async function setBrandLogo(brand, logo) {
  db.prepare('UPDATE products SET brand_logo = ? WHERE brand = ?').run(logo, brand);
}
async function stats() {
  const total = db.prepare('SELECT COUNT(*) n FROM products').get().n;
  const byCategory = db.prepare('SELECT category, COUNT(*) n FROM products GROUP BY category').all();
  const brands = db.prepare("SELECT COUNT(DISTINCT brand) n FROM products WHERE brand<>''").get().n;
  return { total, byCategory, brands };
}
function safe(s){ try { return JSON.parse(s); } catch { return []; } }

function advertiserCounts() {
  const rows = db.prepare("SELECT advertiser, COUNT(*) n FROM products WHERE advertiser <> '' GROUP BY advertiser ORDER BY n DESC").all();
  return rows.map(x => ({ name: x.advertiser, count: x.n }));
}

async function subcategoryFacets() {
  const rows = db.prepare(`SELECT category, subcategory, COUNT(*) c FROM products WHERE subcategory IS NOT NULL AND subcategory <> '' AND category IS NOT NULL AND category <> '' GROUP BY category, subcategory ORDER BY c DESC`).all();
  const out = {};
  for (const row of rows) { (out[row.category] = out[row.category] || []).push({ name: row.subcategory, count: row.c }); }
  return out;
}

async function topBrands(limit) {
  const rows = db.prepare(`SELECT brand, COUNT(*) c FROM products WHERE brand IS NOT NULL AND brand <> '' AND LOWER(brand) NOT IN (SELECT DISTINCT LOWER(advertiser) FROM products WHERE advertiser IS NOT NULL AND advertiser <> '') GROUP BY brand ORDER BY c DESC LIMIT ?`).all(limit || 12);
  return rows.map(function (row) { return { name: row.brand, count: row.c }; });
}

module.exports = { init, upsertMany, pruneOld, query, distinctBrands, setBrandLogo, stats, advertiserCounts, subcategoryFacets, topBrands };
