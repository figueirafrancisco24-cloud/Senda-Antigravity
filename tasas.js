// tasas.js (SERVIDOR) — Tasas oficiales del BCV (USD y EUR)
// Fuente 1: API pública bcv.today (JSON, sin clave)  ·  Fuente 2: espejo jsDelivr  ·  Fuente 3: página oficial bcv.org.ve
const https = require('https');

const CACHE_MS = 3 * 60 * 1000;
const FUENTES_JSON = [
  { nombre: 'BCV vía bcv.today', url: 'https://bcv.today/api/v1/rate.json' },
  { nombre: 'BCV vía jsDelivr', url: 'https://cdn.jsdelivr.net/gh/grupoclip/bcv-api/api/v1/rate.json' }
];
const BCV_URL = 'https://www.bcv.org.ve/';
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

async function fetchJson(url) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store', headers: { 'User-Agent': 'LumenCapital/1.0', Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}

function validarJson(j) {
  const usd = Number(j && j.USD), eur = Number(j && j.EUR);
  const okUsd = Number.isFinite(usd) && usd > 0.01 && usd < 1e7;
  const okEur = Number.isFinite(eur) && eur > 0.01 && eur < 1e7;
  if (!okUsd && !okEur) throw new Error('Respuesta sin tasas válidas');
  return { usd: okUsd ? usd : null, eur: okEur ? eur : null, fechaValor: j.effective_date || j.date || null, actualizadoFuente: j.updated_at || null };
}

// ---------- Respaldo: página oficial del BCV ----------
function getHtml(url, relaxed, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      agent: new https.Agent({ rejectUnauthorized: !relaxed }),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LumenCapital/1.0)', Accept: 'text/html,*/*', 'Accept-Language': 'es-VE,es;q=0.9' },
      timeout: 10000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 3) {
        res.resume();
        return getHtml(new URL(res.headers.location, url).toString(), relaxed, redirects + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let data = ''; res.setEncoding('utf8');
      res.on('data', (c) => { data += c; if (data.length > 3e6) req.destroy(new Error('Respuesta demasiado grande')); });
      res.on('end', () => resolve(data));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
async function descargarBCV() {
  try { return await getHtml(BCV_URL, false); }
  catch (e) {
    if (!/CERT|SELF.SIGNED|UNABLE_TO_VERIFY|EXPIRED|ISSUER/i.test(String(e.code || '') + String(e.message || ''))) throw e;
    return getHtml(BCV_URL, true);
  }
}
const aNumero = (s) => { const n = Number(String(s).trim().replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
function extraer(html, id, sigla) {
  let m = html.match(new RegExp(`id=["']${id}["'][\\s\\S]{0,800}?<strong>\\s*([\\d.,]+)\\s*</strong>`, 'i'));
  if (!m) m = html.match(new RegExp(`\\b${sigla}\\b[\\s\\S]{0,800}?<strong>\\s*([\\d.,]+)\\s*</strong>`, 'i'));
  const v = m ? aNumero(m[1]) : null;
  return v && v > 0.01 && v < 1e7 ? v : null;
}
function extraerFecha(html) {
  let m = html.match(/Fecha\s+Valor:[\s\S]{0,400}?content=["'](\d{4}-\d{2}-\d{2})/i);
  if (m) return m[1];
  const txt = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  m = txt.match(/Fecha\s+Valor:\s*(?:[A-Za-zÁÉÍÓÚáéíóúñ]+,?\s*)?(\d{1,2})\s+([A-Za-zñ]+)\s+(\d{4})/i);
  if (m && MESES[m[2].toLowerCase()]) return `${m[3]}-${String(MESES[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
function parseBCV(html) {
  const usd = extraer(html, 'dolar', 'USD'), eur = extraer(html, 'euro', 'EUR');
  if (!usd && !eur) throw new Error('No se encontraron las tasas en la página del BCV');
  return { usd, eur, fechaValor: extraerFecha(html), actualizadoFuente: null };
}

let cache = { t: 0, data: null };
let inflight = null;

async function cargar() {
  const errores = [];
  for (const f of FUENTES_JSON) {
    try { return { ...validarJson(await fetchJson(f.url)), fuente: f.nombre, consultado: new Date().toISOString() }; }
    catch (e) { errores.push(`${f.nombre}: ${e.message}`); }
  }
  try { return { ...parseBCV(await descargarBCV()), fuente: 'bcv.org.ve', consultado: new Date().toISOString() }; }
  catch (e) { errores.push(`bcv.org.ve: ${e.message}`); }
  throw new Error('Todas las fuentes fallaron → ' + errores.join(' | '));
}

async function getTasas() {
  if (cache.data && Date.now() - cache.t < CACHE_MS) return cache.data;
  if (!inflight) inflight = cargar()
    .then((d) => { cache = { t: Date.now(), data: d }; return d; })
    .catch((e) => { if (cache.data) return { ...cache.data, desactualizado: true }; throw e; })
    .finally(() => { inflight = null; });
  return inflight;
}

module.exports = { getTasas, parseBCV, validarJson };
