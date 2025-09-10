// server.js — live fetch + multi-brand model booster (Node 18+)
const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());

// Optional API key. Set PRICE_API_KEY in env if you want to require it.
const API_KEY = process.env.PRICE_API_KEY || '';
app.use('/api', (req, res, next) => {
  if (!API_KEY) return next(); // open in dev
  const key = req.get('x-api-key') || req.query.key;
  if (key !== API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  next();
});

// ---------- helpers ----------
const toGBP = (n) => Number((+n || 0).toFixed(2));
const uniqueBy = (arr, keyFn) => {
  const seen = new Set();
  return arr.filter((x) => {
    const k = keyFn(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};
const norm = (s) =>
  String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => norm(s).split(' ').filter(Boolean);
const tokenOverlap = (a, b) => {
  if (!a.length || !b.length) return 0;
  const B = new Set(b);
  let hit = 0;
  for (const t of a) if (B.has(t)) hit++;
  return hit / Math.max(a.length, b.length);
};

// ---------- live provider (DummyJSON) ----------
async function searchDummyPhones(query) {
  const url = new URL('https://dummyjson.com/products/search');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '30');

  const r = await fetch(url);
  if (!r.ok) return [];

  const data = await r.json();
  const products = Array.isArray(data.products) ? data.products : [];

  const looksLikePhone = (p) =>
    /phone|iphone|pixel|galaxy|samsung|xiaomi|oneplus|huawei|nokia|motorola|nothing/i
      .test(`${p.title} ${p.category} ${p.brand}`);

  return products
    .filter(looksLikePhone)
    .map((p) => {
      const queryText = `${p.brand || ''} ${p.title}`.trim();
      const q = encodeURIComponent(queryText);
      return {
        store: p.brand || 'Shop',
        title: p.title,
        searchQuery: queryText,
        priceGBP: toGBP(p.price),                          // demo prices; treat as GBP
        url: `https://www.google.com/search?tbm=shop&q=${q}`,
        detailsUrl: `https://dummyjson.com/products/${p.id}`,
        shipping: 'Standard',
        inStock: (p.stock ?? 0) > 0,
        image: p.thumbnail || null,
        updatedAt: new Date().toISOString(),
        id: `dummy-${p.id}`,
      };
    });
}

// ---------- retailer quick links ----------
function retailerSearchLinks(queryText, brand = '') {
  const s = encodeURIComponent(queryText);
  const links = {
    google: `https://www.google.com/search?tbm=shop&q=${s}`,
    amazon: `https://www.amazon.co.uk/s?k=${s}`,
    ebay:   `https://www.ebay.co.uk/sch/i.html?_nkw=${s}`,
    argos:  `https://www.argos.co.uk/search/${s}/`,
    currys: `https://www.currys.co.uk/search?q=${s}`,
    johnlewis: `https://www.johnlewis.com/search?search-term=${s}`
  };
  // brand stores where sensible
  const brandLow = brand.toLowerCase();
  if (brandLow.includes('apple'))   links.brand = `https://www.apple.com/uk/search/${s}`;
  if (brandLow.includes('samsung')) links.brand = `https://www.samsung.com/uk/search/?searchvalue=${s}`;
  if (brandLow.includes('google'))  links.brand = `https://store.google.com/gb/search?q=${s}`;
  if (brandLow.includes('oneplus')) links.brand = `https://www.oneplus.com/uk/search?keyword=${s}`;
  if (brandLow.includes('xiaomi'))  links.brand = `https://www.mi.com/uk/search?keyword=${s}`;
  if (brandLow.includes('nothing')) links.brand = `https://nothing.tech/pages/search?type=product&q=${s}`;
  if (brandLow.includes('motorola')) links.brand = `https://www.motorola.co.uk/search?query=${s}`;
  return links;
}

// ---------- boost catalog (recent/popular models) ----------
/*
  Each entry:
  - brand: string
  - title: canonical product name (what we show in the card)
  - keys: array of strings used to match (short names & common variations)
*/
const BOOST_MODELS = [
  // Apple 15 / 16 series
  { brand: 'Apple',  title: 'Apple iPhone 16 Pro Max', keys: ['iphone 16 pro max','16 pro max','ip 16 pm'] },
  { brand: 'Apple',  title: 'Apple iPhone 16 Pro',     keys: ['iphone 16 pro','16 pro'] },
  { brand: 'Apple',  title: 'Apple iPhone 16 Plus',    keys: ['iphone 16 plus','16 plus'] },
  { brand: 'Apple',  title: 'Apple iPhone 16',         keys: ['iphone 16'] },
  { brand: 'Apple',  title: 'Apple iPhone 15 Pro Max', keys: ['iphone 15 pro max','15 pro max'] },
  { brand: 'Apple',  title: 'Apple iPhone 15 Pro',     keys: ['iphone 15 pro','15 pro'] },
  { brand: 'Apple',  title: 'Apple iPhone 15 Plus',    keys: ['iphone 15 plus','15 plus'] },
  { brand: 'Apple',  title: 'Apple iPhone 15',         keys: ['iphone 15'] },

  // Samsung S24 (+ early S25 match)
  { brand: 'Samsung', title: 'Samsung Galaxy S24 Ultra', keys: ['s24 ultra','galaxy s24 ultra'] },
  { brand: 'Samsung', title: 'Samsung Galaxy S24+',      keys: ['s24 plus','galaxy s24 plus','s24+'] },
  { brand: 'Samsung', title: 'Samsung Galaxy S24',       keys: ['s24','galaxy s24'] },
  { brand: 'Samsung', title: 'Samsung Galaxy S25 Ultra', keys: ['s25 ultra','galaxy s25 ultra'] },
  { brand: 'Samsung', title: 'Samsung Galaxy S25',       keys: ['s25','galaxy s25'] },

  // Google Pixel 8/9 series
  { brand: 'Google',  title: 'Google Pixel 9 Pro',   keys: ['pixel 9 pro','pixel 9pro'] },
  { brand: 'Google',  title: 'Google Pixel 9',       keys: ['pixel 9'] },
  { brand: 'Google',  title: 'Google Pixel 8 Pro',   keys: ['pixel 8 pro','pixel 8pro'] },
  { brand: 'Google',  title: 'Google Pixel 8a',      keys: ['pixel 8a','pixel 8 a'] },
  { brand: 'Google',  title: 'Google Pixel 8',       keys: ['pixel 8'] },

  // OnePlus
  { brand: 'OnePlus', title: 'OnePlus 12',   keys: ['oneplus 12','op 12'] },
  { brand: 'OnePlus', title: 'OnePlus 12R',  keys: ['oneplus 12r','12 r'] },

  // Xiaomi 14 series
  { brand: 'Xiaomi',  title: 'Xiaomi 14 Ultra', keys: ['xiaomi 14 ultra','mi 14 ultra'] },
  { brand: 'Xiaomi',  title: 'Xiaomi 14',       keys: ['xiaomi 14','mi 14'] },
  { brand: 'Xiaomi',  title: 'Xiaomi 14T',      keys: ['xiaomi 14t','mi 14t'] },

  // Nothing
  { brand: 'Nothing', title: 'Nothing Phone (2a)', keys: ['nothing phone 2a','phone 2a'] },
  { brand: 'Nothing', title: 'Nothing Phone (2)',  keys: ['nothing phone 2','phone 2'] },

  // Motorola
  { brand: 'Motorola', title: 'Motorola Edge 50 Pro', keys: ['edge 50 pro','motorola edge 50 pro'] },
  { brand: 'Motorola', title: 'Motorola Razr 50',     keys: ['razr 50','motorola razr 50'] },
];

// score how well a query matches a boost model
function scoreModelMatch(q, model) {
  const nq = norm(q);
  const tkQ = tokens(nq);
  const inKeys = model.keys.some((k) => nq.includes(norm(k)));
  const tkM = tokens(model.title + ' ' + model.brand);
  const overlap = tokenOverlap(tkQ, tkM);
  return (inKeys ? 0.7 : 0) + overlap * 0.6; // 0..1.3
}

// build boost offers for a model
function buildBoostOffers(model) {
  const qText = model.title;
  const links = retailerSearchLinks(qText, model.brand);

  const mk = (store, url) => ({
    store,
    title: model.title,
    searchQuery: qText,
    priceGBP: null,
    url,
    shipping: 'Varies',
    inStock: true,
    image: null,
    updatedAt: new Date().toISOString(),
    id: `boost-${store.toLowerCase().replace(/\s+/g, '-')}-${qText.toLowerCase().replace(/\s+/g, '-')}`,
  });

  const base = [
    mk('Google Shopping', links.google),
    mk('Amazon', links.amazon),
    mk('eBay', links.ebay),
    mk('Argos', links.argos),
    mk('Currys', links.currys),
    mk('John Lewis', links.johnlewis),
  ];
  if (links.brand) base.unshift(mk(model.brand, links.brand));
  return base;
}

function boostFromQuery(rawQuery) {
  const scored = BOOST_MODELS
    .map((m) => ({ m, score: scoreModelMatch(rawQuery, m) }))
    .filter((x) => x.score >= 0.55)     // threshold to include
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)                        // at most 3 matched models
    .flatMap((x) => buildBoostOffers(x.m));
  return scored;
}

// ---------- route ----------
app.get('/api/search', async (req, res) => {
  const q = String(req.query.query || '').trim().slice(0, 160);
  if (!q) return res.status(400).json({ offers: [] });

  try {
    const [live] = await Promise.all([searchDummyPhones(q)]);
    const boosted = boostFromQuery(q);

    const merged = uniqueBy(
      [...live, ...boosted],
      (o) => `${(o.store||'')}|${(o.title||'')}|${(o.url||'')}`
    ).sort((a, b) =>
      (a.priceGBP ?? Number.POSITIVE_INFINITY) - (b.priceGBP ?? Number.POSITIVE_INFINITY)
    );

    res.json({ offers: merged });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => console.log(`API running at http://localhost:${PORT}`));
