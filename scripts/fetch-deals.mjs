import fetch from 'node-fetch';
#!/usr/bin/env node
/**
 * Mergelytics – RSS → Enriched deals JSON
 * Requires: npm i rss-parser dotenv string-similarity country-list node-fetch
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import RSSParser from 'rss-parser';
import fetch from 'node-fetch';
import similarity from 'string-similarity';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const parser = new RSSParser({
  timeout: 10000,
  headers: { 'User-Agent': 'MergelyticsBot/1.0 (+contact@mergelytics.com)' }
});

// ---------- Config ----------
const OUTFILE = path.join(__dirname, '..', 'public', 'data', 'deals.json');

// Add/adjust feeds as needed
const FEEDS = [
  'https://www.reuters.com/finance/deals/rss',
  'https://www.reuters.com/rssFeed/businessNews',
  'https://feeds.reuters.com/reuters/businessNews',
  'https://www.prnewswire.com/rss/industry/financial-services-latest-news.rss',
  'https://www.businesswire.com/portal/site/home/news/industry/?vnsId=31348&newsLang=en&rss=1',
  'https://www.ft.com/rss/companies/mergers-acquisitions',
];

// (optionally) restrict to last N days
const MAX_AGE_DAYS = 45;

// Financial Modeling Prep API
const FMP_KEY = process.env.FMP_API_KEY || '';
const FMP_SEARCH_URL = (q) =>
  `https://financialmodelingprep.com/api/v3/search?query=${encodeURIComponent(q)}&limit=10&apikey=${FMP_KEY}`;
const FMP_PROFILE_URL = (sym) =>
  `https://financialmodelingprep.com/api/v3/profile/${encodeURIComponent(sym)}?apikey=${FMP_KEY}`;

// Normalization helpers
const STRIP_SUFFIX = /\b(inc\.?|corp\.?|corporation|ltd\.?|plc|nv|ag|sa|se|sas|oy|ab|gmbh|s\.?p\.?a\.?|k\.?k\.?|co\.?|limited|holdings?)\b/gi;
const cleanName = (s = '') =>
  s
    .replace(/[™®©]/g, ' ')
    .replace(STRIP_SUFFIX, '')
    .replace(/[^a-z0-9&\-\.\s]/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

const INDUSTRY_KEYWORDS = [
  ['Technology', ['software','saas','cloud','ai','chip','semiconductor','cyber','data','devops','gaming','iot']],
  ['Healthcare', ['biotech','pharma','clinic','hospital','medtech','vaccine','oncology','diagnostic','therapeutic']],
  ['Financial Services', ['bank','fintech','insurance','insurer','broker','asset','private equity','lender','payments']],
  ['Energy', ['oil','gas','renewable','solar','wind','battery','lithium','power','hydrogen']],
  ['Industrial', ['industrial','manufacturing','machinery','automation','aerospace','defense','logistics','transport']],
  ['Consumer/Retail', ['retail','consumer','ecommerce','apparel','food','beverage','restaurant','CPG']],
  ['Real Estate', ['real estate','property','reit','construction','developer']],
  ['Telecom', ['telecom','5g','fiber','broadband','carrier','mobile']],
  ['Media', ['media','broadcast','streaming','publishing','advertising','adtech']],
];

const TLD_COUNTRY = {
  '.de':'Germany','.at':'Austria','.ch':'Switzerland','.nl':'Netherlands',
  '.be':'Belgium','.lu':'Luxembourg','.fr':'France','.it':'Italy','.es':'Spain',
  '.pl':'Poland','.se':'Sweden','.no':'Norway','.dk':'Denmark','.fi':'Finland',
  '.ie':'Ireland','.pt':'Portugal','.cz':'Czechia','.uk':'United Kingdom','.co.uk':'United Kingdom',
  '.ca':'Canada','.au':'Australia','.in':'India','.sg':'Singapore',
};

// util
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const isRecent = (iso) => {
  if (!iso) return true;
  const dt = new Date(iso);
  const ago = new Date();
  ago.setDate(ago.getDate() - MAX_AGE_DAYS);
  return dt >= ago;
};
const parseDate = (d) => {
  try {
    // RSS often publishes ISO or RFC formats—let Date handle it.
    const dt = new Date(d);
    if (isNaN(dt)) return undefined;
    return dt.toISOString().slice(0,10);
  } catch { return undefined; }
};
const countryFromUrl = (url = '') => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const match = Object.keys(TLD_COUNTRY).find(tld => host.endsWith(tld));
    return match ? TLD_COUNTRY[match] : undefined;
  } catch { return undefined; }
};
const inferIndustry = (text = '') => {
  const t = text.toLowerCase();
  for (const [ind, keys] of INDUSTRY_KEYWORDS) {
    if (keys.some(k => t.includes(k))) return ind;
  }
  return undefined;
};
const parseMoney = (text = '') => {
  // returns USD/M values if $, EUR/M if €
  const t = text.replace(/,/g,'');
  // $12.3B / $120M
  let m = t.match(/\$([\d\.]+)\s*(billion|bn|b|million|mn|m)\b/i);
  if (m) {
    let val = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (unit.startsWith('b')) val *= 1000;
    return { valueM: val, currency: 'USD' };
  }
  // €10.5B / €250M
  m = t.match(/[€|eur]\s*([\d\.]+)\s*(billion|bn|b|million|mn|m)\b/i);
  if (m) {
    let val = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (unit.startsWith('b')) val *= 1000;
    return { valueM: val, currency: 'EUR' };
  }
  return undefined;
};
const parseAcquirerTarget = (title = '') => {
  // Flexible headline parsing
  const t = title.replace(/–/g,'-');

  let m = t.match(/(.+?)\s+(?:to\s+)?acquire[s]?\s+(.+)/i);
  if (!m) m = t.match(/(.+?)\s+buys?\s+(.+)/i);
  if (!m) m = t.match(/(.+?)\s+merg(?:e|es)\s+with\s+(.+)/i);
  if (!m) return {};

  return {
    acquirer: cleanName(m[1]),
    target: cleanName(m[2].replace(/for\s+.+$/i,'').replace(/in\s+.+$/i,''))
  };
};
const keyOf = (d) => [cleanName(d.acquirer), cleanName(d.target), d.date].join('|').toLowerCase();
const dedupe = (arr) => {
  const seen = new Set();
  return arr.filter(d => {
    const k = keyOf(d);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

// ---------- FMP lookup ----------
async function enrichCompany(name, evidenceBag = {}) {
  if (!FMP_KEY || !name) return { evidence: { ...evidenceBag } };

  const q = cleanName(name);
  const res = await fetch(FMP_SEARCH_URL(q));
  if (!res.ok) return { evidence: { ...evidenceBag } };
  const hits = await res.json();

  // score names
  let best = null;
  let bestScore = 0;
  for (const h of hits) {
    const score = similarity.compareTwoStrings(cleanName(h.name || ''), q);
    if (score > bestScore) { best = h; bestScore = score; }
  }
  if (!best || bestScore < 0.55) return { evidence: { ...evidenceBag } };

  // profile
  await sleep(200);
  const rp = await fetch(FMP_PROFILE_URL(best.symbol));
  if (!rp.ok) return { evidence: { ...evidenceBag } };
  const prof = await rp.json();
  const p = Array.isArray(prof) ? prof[0] : null;
  if (!p) return { evidence: { ...evidenceBag } };

  return {
    country: p.country || undefined,
    industry: p.industry || undefined,
    sector: p.sector || undefined,
    evidence: { ...evidenceBag, from: [...(evidenceBag.from||[]), 'fmp'] }
  };
}

// ---------- Main ----------
(async () => {
  console.log('Fetching RSS…');

  const items = [];
  for (const feed of FEEDS) {
    try {
      const f = await parser.parseURL(feed);
      for (const e of f.items || []) {
        const date = parseDate(e.isoDate || e.pubDate || e.published || e.updated);
        if (MAX_AGE_DAYS && date && !isRecent(date)) continue;

        const title = e.title || '';
        const desc = e.contentSnippet || e.summary || e.content || '';
        const link = e.link || e.guid || '';

        const parties = parseAcquirerTarget(title);
        if (!parties.acquirer && !parties.target) continue;

        const money = parseMoney(`${title} ${desc}`) || {};
        const row = {
          source: feed,
          link,
          title,
          summary: desc,
          date,
          acquirer: parties.acquirer || undefined,
          target: parties.target || undefined,
          dealValue: money.valueM,        // millions
          currency: money.currency,
          evRevenue: undefined,
          evEbitda: undefined,
          peRatio: undefined,
          country: undefined,             // will enrich
          industry: undefined,
          sector: undefined,
          evidence: { from: ['rss'], country: {} }
        };

        // country fallback from TLD
        const cFromTld = countryFromUrl(link);
        if (cFromTld) {
          row.country = row.country || cFromTld;
          row.evidence.country.tld = cFromTld;
        }

        // industry fallback from keywords
        const kwInd = inferIndustry(`${title} ${desc}`);
        if (kwInd && !row.industry) {
          row.industry = kwInd;
          row.evidence.from.push('keyword');
        }

        items.push(row);
      }
      await sleep(150);
    } catch (err) {
      console.error('Feed error', feed, err.message);
    }
  }

  console.log(`Parsed ${items.length} candidate headlines`);
  console.log('Enriching with FMP…');

  const enriched = [];
  for (const d of items) {
    // prefer acquirer metadata, fallback to target
    let enrichedAcq = await enrichCompany(d.acquirer, d.evidence);
    let enrichedTgt = await enrichCompany(d.target, d.evidence);

    // Fill fields if missing (acquirer first)
    const prefer = (a, b) => a || b;
    d.country = prefer(d.country, prefer(enrichedAcq.country, enrichedTgt.country));
    d.industry = prefer(d.industry, prefer(enrichedAcq.industry, enrichedTgt.industry));
    d.sector = prefer(d.sector, prefer(enrichedAcq.sector, enrichedTgt.sector));
    d.evidence = {
      ...d.evidence,
      from: Array.from(new Set([
        ...(d.evidence.from||[]),
        ...(enrichedAcq.evidence?.from||[]),
        ...(enrichedTgt.evidence?.from||[])
      ]))
    };

    enriched.push(d);
    await sleep(150);
  }

  // Clean & dedupe
  let rows = enriched
    .map(r => ({
      ...r,
      acquirer: r.acquirer || 'Unknown',
      target: r.target || 'Unknown',
      sector: r.sector || 'Unknown',
      industry: r.industry || 'Unknown',
      country: r.country || 'Unknown',
    }));

  rows = dedupe(rows);

  // Sort by value desc by default
  rows.sort((a, b) => (b.dealValue || 0) - (a.dealValue || 0));

  // Ensure output dir exists
  const outDir = path.dirname(OUTFILE);
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(OUTFILE, JSON.stringify(rows, null, 2), 'utf8');
  console.log(`Wrote ${rows.length} items → ${OUTFILE}`);
})();
