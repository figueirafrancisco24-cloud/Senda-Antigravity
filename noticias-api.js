// noticias-api.js — Noticias recientes por cada acción del portafolio (Yahoo Finance + Google Noticias, RSS públicos)
const TIMEOUT_MS = 8000;
const CACHE_MS = 5 * 60 * 1000;
const POR_ACCION = 12;
const MAX_DIAS = 30;
const MAX_ACCIONES = 20;
const UA = 'Mozilla/5.0 (compatible; LumenCapital/1.0)';

// ---------- Lectura de RSS ----------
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
  const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  return m ? m[1] : '';
}

function parseRSS(xml, medioDefecto, idioma) {
  const items = [];
  const bloques = String(xml).split(/<item[\s>]/i).slice(1);
  for (const raw of bloques) {
    const b = raw.split(/<\/item>/i)[0];
    const medio = strip(tag(b, 'source')) || medioDefecto || '';
    let titulo = strip(tag(b, 'title'));
    if (medio && titulo.toLowerCase().endsWith(' - ' + medio.toLowerCase())) titulo = titulo.slice(0, -(medio.length + 3)).trim();
    const url = strip(tag(b, 'link'));
    const fecha = new Date(strip(tag(b, 'pubDate')));
    if (!titulo || !/^https?:\/\//i.test(url) || isNaN(fecha)) continue;
    if (Date.now() - fecha.getTime() > MAX_DIAS * 86400000) continue;
    if (fecha.getTime() - Date.now() > 3600000) continue;
    items.push({ titulo, url, fecha: fecha.toISOString(), medio: medio || 'Fuente no indicada', idioma });
  }
  return items;
}

// "Apple Inc." -> "Apple" · "Alphabet Inc. Class C" -> "Alphabet" · "NVIDIA Corporation" -> "NVIDIA"
function nombreCorto(nombre, simbolo) {
  let n = String(nombre || '').replace(/\b(class|clase)\s+[a-z]\b/gi, ' ');
  n = n.replace(/[,.]/g, ' ');
  n = n.replace(/\b(inc|incorporated|corporation|corp|company|co|ltd|limited|plc|holdings?|group|the|n\.?v|s\.?a|ag|llc)\b/gi, ' ');
  n = n.replace(/\s+/g, ' ').trim();
  return n.length >= 2 ? n : simbolo;
}

const gn = (q, hl, gl, ceid) => 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=' + hl + '&gl=' + gl + '&ceid=' + ceid;
function fuentesDe(simbolo, corto) {
  const yahooSim = simbolo.replace(/\./g, '-');
  return [
    { medio: 'Yahoo Finance', idioma: 'en', url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=' + encodeURIComponent(yahooSim) + '&region=US&lang=en-US' },
    { medio: '', idioma: 'en', url: gn('(' + simbolo + ' OR "' + corto + '") (stock OR shares OR earnings OR investors) when:30d', 'en-US', 'US', 'US:en') },
    { medio: '', idioma: 'es', url: gn('("' + corto + '" OR ' + simbolo + ') (acciones OR bolsa OR resultados OR inversión) when:30d', 'es-419', 'US', 'US:es-419') }
  ];
}

async function bajar(f) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(f.url, { signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return parseRSS(await r.text(), f.medio, f.idioma);
  } finally { clearTimeout(to); }
}

const norm = (t) => t.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, ' ').trim().slice(0, 70);

// Une las fuentes, quita repetidas, ordena por fecha (más reciente primero) y se queda con las últimas 12
function combinar(listas, tope) {
  const vistos = new Set();
  const todas = [];
  listas.forEach((l) => l.forEach((it) => {
    const k = norm(it.titulo);
    if (!k || vistos.has(k)) return;
    vistos.add(k); todas.push(it);
  }));
  todas.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
  return todas.slice(0, tope || POR_ACCION);
}

const cache = new Map();
async function noticiasDe(simbolo, nombre) {
  const key = simbolo;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < CACHE_MS) return hit.data;
  const corto = nombreCorto(nombre, simbolo);
  const res = await Promise.allSettled(fuentesDe(simbolo, corto).map(bajar));
  const ok = res.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!ok.length) throw new Error('Ninguna fuente respondió.');
  const data = { simbolo, nombre: corto, items: combinar(ok, POR_ACCION) };
  if (cache.size > 200) cache.clear();
  cache.set(key, { t: Date.now(), data });
  return data;
}

async function enLotes(items, tam, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(tam, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

const limites = new Map();
function excede(uid, max) {
  const now = Date.now();
  const e = limites.get(uid) || { t: now, n: 0 };
  if (now - e.t > 60000) { e.t = now; e.n = 0; }
  e.n++; limites.set(uid, e);
  return e.n > max;
}

// ---------- Ruta ----------
function registrarNoticias(app, requireAuth, pool, wrap) {
  app.get('/api/portafolios/:id/noticias', requireAuth, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Portafolio inválido.' });
    if (excede(req.user.id, 20)) return res.status(429).json({ error: 'Demasiadas consultas. Espera un momento.' });
    const ok = (await pool.query(`SELECT 1 FROM portafolios WHERE id=$1 AND usuario_id=$2`, [id, req.user.id])).rows.length;
    if (!ok) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    const activos = (await pool.query(`SELECT simbolo, nombre FROM portafolio_activos WHERE portafolio_id=$1 ORDER BY id`, [id])).rows;
    const usados = activos.slice(0, MAX_ACCIONES);
    const grupos = await enLotes(usados, 4, async (a) => {
      try { return await noticiasDe(a.simbolo, a.nombre); }
      catch (e) { console.error('Noticias de ' + a.simbolo + ':', e.message); return { simbolo: a.simbolo, nombre: nombreCorto(a.nombre, a.simbolo), items: [], error: true }; }
    });
    res.set('Cache-Control', 'no-store');
    res.json({ grupos, porAccion: POR_ACCION, omitidas: Math.max(0, activos.length - usados.length), actualizado: new Date().toISOString(), fuentes: 'Yahoo Finance · Google Noticias' });
  }));
}

module.exports = { registrarNoticias, parseRSS, combinar, nombreCorto, fuentesDe, noticiasDe };
