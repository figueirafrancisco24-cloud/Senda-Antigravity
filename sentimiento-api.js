// sentimiento-api.js — Sentimiento del mercado (CNN Fear & Greed Index)
const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10000;
const URL_CNN = 'https://production.dataviz.cnn.io/index/fearandgreed/graphdata';

function tono(score) {
  if (score < 45) return 'bearish';
  if (score <= 55) return 'neutral';
  return 'bullish';
}

const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);

async function cargar() {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(URL_CNN, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        Origin: 'https://edition.cnn.com',
        Referer: 'https://edition.cnn.com/markets/fear-and-greed'
      }
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const fg = j && j.fear_and_greed;
    const score = num(fg && fg.score);
    if (score === null) throw new Error('Respuesta sin puntaje');
    return {
      fuente: 'CNN Fear & Greed Index',
      score,
      tono: tono(score),
      rating: String(fg.rating || '').toLowerCase(),
      cierrePrevio: num(fg.previous_close),
      semana: num(fg.previous_1_week),
      mes: num(fg.previous_1_month),
      anio: num(fg.previous_1_year),
      timestamp: fg.timestamp || null,
      consultado: new Date().toISOString()
    };
  } finally { clearTimeout(to); }
}

let cache = { t: 0, data: null };
let inflight = null;

async function getSentimiento() {
  if (cache.data && Date.now() - cache.t < CACHE_MS) return cache.data;
  if (!inflight) inflight = cargar()
    .then((d) => { cache = { t: Date.now(), data: d }; return d; })
    .catch((e) => { if (cache.data) return { ...cache.data, desactualizado: true }; throw e; })
    .finally(() => { inflight = null; });
  return inflight;
}

function registrarSentimiento(app, requireAuth) {
  app.get('/api/mercado/sentimiento', requireAuth, async (req, res) => {
    try { res.set('Cache-Control', 'no-store'); res.json(await getSentimiento()); }
    catch (e) { console.error('Sentimiento:', e.message); res.status(502).json({ error: 'No se pudo obtener el sentimiento del mercado.' }); }
  });
}

module.exports = { registrarSentimiento, getSentimiento };
