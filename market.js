// market.js — Empresas de mayor capitalización (fuente: TradingView)
const CACHE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 10000;
const URL_SCAN = 'https://scanner.tradingview.com/global/scan';
const LIMITE = 10;

async function cargar() {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(URL_SCAN, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; LumenCapital/1.0)', Accept: 'application/json' },
      body: JSON.stringify({
        columns: ['name', 'description', 'close', 'change', 'market_cap_basic', 'currency'],
        filter: [
          { left: 'type', operation: 'equal', right: 'stock' },
          { left: 'is_primary', operation: 'equal', right: true }
        ],
        options: { lang: 'es' },
        sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
        range: [0, LIMITE]
      })
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const items = (j.data || []).map((x) => {
      const [simbolo, nombre, precio, cambio, cap, moneda] = x.d || [];
      return { simbolo, nombre, precio, cambioPct: cambio, capUsd: cap, moneda, bolsa: String(x.s || '').split(':')[0] };
    }).filter((i) => i.simbolo && Number.isFinite(i.precio));
    if (!items.length) throw new Error('Respuesta vacía');
    return { fuente: 'TradingView', actualizado: new Date().toISOString(), items };
  } finally { clearTimeout(to); }
}

let cache = { t: 0, data: null };
let inflight = null;

async function getLideres() {
  if (cache.data && Date.now() - cache.t < CACHE_MS) return cache.data;
  if (!inflight) inflight = cargar()
    .then((d) => { cache = { t: Date.now(), data: d }; return d; })
    .catch((e) => { if (cache.data) return { ...cache.data, desactualizado: true }; throw e; })
    .finally(() => { inflight = null; });
  return inflight;
}

module.exports = { getLideres };
