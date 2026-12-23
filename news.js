// news.js — Agregador de noticias financieras en tiempo real (RSS públicos, sin clave de API)
const CACHE_MS = 90 * 1000;
const TIMEOUT_MS = 9000;

const gn = (q, hl, gl, ceid) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;

const FEEDS = [
  { id: 'mercado-global', categoria: 'mercado', lugar: 'EE. UU. / Global', maxDias: 3,
    url: gn('("stock market" OR "Wall Street" OR Nasdaq OR "S&P 500" OR "Federal Reserve") when:2d', 'en-US', 'US', 'US:en') },
  { id: 'acciones', categoria: 'acciones', lugar: 'EE. UU.', maxDias: 3,
    url: gn('(AAPL OR Apple OR Nvidia OR Microsoft OR Tesla OR Amazon OR Alphabet OR Meta) (stock OR shares) when:2d', 'en-US', 'US', 'US:en') },
  { id: 'yahoo-aapl', categoria: 'acciones', lugar: 'EE. UU.', maxDias: 3, medio: 'Yahoo Finance',
    url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=AAPL&region=US&lang=en-US' },
  { id: 'inversiones', categoria: 'inversiones', lugar: 'Global', maxDias: 4,
    url: gn('(inversiones OR "mercado de valores" OR "bolsas" OR "mercados financieros") when:3d', 'es-419', 'US', 'US:es-419') },
  { id: 'venezuela-mercado', categoria: 'venezuela', lugar: 'Venezuela', maxDias: 10,
    url: gn('("Bolsa de Valores de Caracas" OR SUNAVAL OR "mercado de capitales" OR BCV OR "tipo de cambio" OR "banca") Venezuela when:7d', 'es-419', 'VE', 'VE:es-419') },
  { id: 'venezuela-empresas', categoria: 'venezuela', lugar: 'Venezuela', maxDias: 10,
    url: gn('(Banesco OR Mercantil OR "Banco de Venezuela" OR PDVSA OR "Banco Provincial" OR Cantv OR Polar) when:7d', 'es-419', 'VE', 'VE:es-419') }
];

const EMPRESAS = [
  [/\b(apple|aapl|iphone)\b/i, 'Apple (AAPL)'], [/\b(microsoft|msft)\b/i, 'Microsoft'],
  [/\b(nvidia|nvda)\b/i, 'Nvidia'], [/\b(tesla|tsla)\b/i, 'Tesla'],
  [/\b(amazon|amzn)\b/i, 'Amazon'], [/\b(alphabet|google|googl)\b/i, 'Alphabet'],
  [/\b(meta platforms|facebook|instagram)\b|\bmeta\b(?=.*\b(stock|shares|acciones)\b)/i, 'Meta'],
  [/\b(jpmorgan|jp morgan)\b/i, 'JPMorgan'], [/\b(goldman sachs)\b/i, 'Goldman Sachs'],
  [/\b(berkshire)\b/i, 'Berkshire Hathaway'], [/\b(exxon)\b/i, 'ExxonMobil'], [/\b(chevron)\b/i, 'Chevron'],
  [/\bpdvsa\b/i, 'PDVSA'], [/\bbanesco\b/i, 'Banesco'], [/\bmercantil\b/i, 'Banco Mercantil'],
  [/banco de venezuela/i, 'Banco de Venezuela'], [/\bprovincial\b/i, 'BBVA Provincial'],
  [/\bcantv\b/i, 'Cantv'], [/empresas polar|\bpolar\b/i, 'Empresas Polar'],
  [/bolsa de valores de caracas|\bbvc\b/i, 'Bolsa de Valores de Caracas'],
  [/\bsunaval\b/i, 'SUNAVAL'], [/\bbcv\b|banco central de venezuela/i, 'Banco Central de Venezuela'],
  [/\bsudeban\b/i, 'SUDEBAN'],
  [/\b(federal reserve|the fed)\b|\bfed\b/i, 'Reserva Federal'], [/\bnasdaq\b/i, 'Nasdaq'],
  [/s&p 500/i, 'S&P 500'], [/dow jones/i, 'Dow Jones'], [/\bopep\b|\bopec\b/i, 'OPEP']
];

function decode(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}
const strip = (s) => decode(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
}
function detectarEmpresas(texto) {
  const out = [];
  for (const [re, nombre] of EMPRESAS) if (re.test(texto) && !out.includes(nombre)) out.push(nombre);
  return out.slice(0, 3);
}

function parseRSS(xml, feed) {
  const items = [];
  const bloques = String(xml).split(/<item[\s>]/i).slice(1);
  for (const raw of bloques) {
    const b = raw.split(/<\/item>/i)[0];
    const medio = strip(tag(b, 'source')) || feed.medio || '';
    let titulo = strip(tag(b, 'title'));
    if (medio && titulo.toLowerCase().endsWith(' - ' + medio.toLowerCase())) titulo = titulo.slice(0, -(medio.length + 3)).trim();
    const url = strip(tag(b, 'link'));
    const fecha = new Date(strip(tag(b, 'pubDate')));
    if (!titulo || !/^https?:\/\//i.test(url) || isNaN(fecha)) continue;
    if (Date.now() - fecha.getTime() > feed.maxDias * 86400000) continue;
    if (fecha.getTime() - Date.now() > 3600000) continue;
    let lugar = feed.lugar;
    if (/venezuela|caracas|bcv|sunaval|bol[ií]var/i.test(titulo)) lugar = 'Venezuela';
    items.push({ titulo, url, fecha: fecha.toISOString(), medio: medio || 'Fuente no indicada',
      categoria: feed.categoria, lugar, empresas: detectarEmpresas(titulo) });
  }
  return items;
}

async function fetchFeed(feed) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(feed.url, { signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LumenCapital/1.0)', Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return parseRSS(await r.text(), feed);
  } finally { clearTimeout(to); }
}

const norm = (t) => t.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, ' ').trim().slice(0, 70);
let cache = { t: 0, data: null };
let inflight = null;

async function cargar() {
  const res = await Promise.allSettled(FEEDS.map(fetchFeed));
  const vistos = new Set(); const items = []; let ok = 0; const fallidas = [];
  res.forEach((r, i) => {
    if (r.status !== 'fulfilled') { fallidas.push(FEEDS[i].id); return; }
    ok++;
    for (const it of r.value) { const k = norm(it.titulo); if (vistos.has(k)) continue; vistos.add(k); items.push(it); }
  });
  if (!ok) throw new Error('Ninguna fuente respondió');
  items.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
  return { actualizado: new Date().toISOString(), total: items.length, fuentesOk: ok, fuentesFallidas: fallidas,
    items: items.slice(0, 60).map((it, i) => ({ id: i + 1, ...it })) };
}

async function getNews() {
  if (cache.data && Date.now() - cache.t < CACHE_MS) return cache.data;
  if (!inflight) inflight = cargar().then((d) => { cache = { t: Date.now(), data: d }; return d; })
    .catch((e) => { if (cache.data) return cache.data; throw e; })
    .finally(() => { inflight = null; });
  return inflight;
}

module.exports = { getNews, parseRSS, detectarEmpresas };
