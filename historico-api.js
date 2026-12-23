// historico-api.js — Históricos de precios por rango (1D, 1S, 1M, 3M, YTD, 1A, 3A)
// Rutas:
//   GET /api/historico/:simbolo?rango=1M            -> precios de una acción (pestaña Portafolio > Composición)
//   GET /api/portafolios/:id/rango?rango=1A         -> series para las dos gráficas de Técnico
const { INPC_MENSUAL } = require('./datos-economicos');
const { anclasBCV, bcvEn } = require('./analisis-api');

const TIMEOUT_MS = 9000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// Para cambiar un rango (por ejemplo 3A -> 5A) solo hay que editar esta tabla y la lista RANGOS de public/rangos.js
const RANGOS = {
  '1D':  { range: '1d',  interval: '5m',  ttl: 2 * 60e3 },
  '1S':  { range: '5d',  interval: '30m', ttl: 5 * 60e3 },
  '1M':  { range: '1mo', interval: '60m', ttl: 10 * 60e3 },
  '3M':  { range: '3mo', interval: '1d',  ttl: 15 * 60e3 },
  'YTD': { range: 'ytd', interval: '1d',  ttl: 15 * 60e3 },
  '1A':  { range: '1y',  interval: '1d',  ttl: 30 * 60e3 },
  '3A':  { dias: 3 * 365, interval: '1wk', ttl: 60 * 60e3 }
};

const r2 = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);
const iso = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);

async function fetchJson(url) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}

function parsear(resp) {
  const res = resp && resp.chart && Array.isArray(resp.chart.result) ? resp.chart.result[0] : null;
  if (!res) throw new Error('Sin datos.');
  const ts = Array.isArray(res.timestamp) ? res.timestamp : [];
  const q = res.indicators && res.indicators.quote && res.indicators.quote[0];
  const cl = (q && Array.isArray(q.close)) ? q.close : [];
  const t = [], c = [];
  for (let i = 0; i < ts.length; i++) {
    if (cl[i] == null || !Number.isFinite(cl[i])) continue;
    t.push(ts[i]); c.push(cl[i]);
  }
  const m = res.meta || {};
  const prev = Number.isFinite(m.chartPreviousClose) ? m.chartPreviousClose : (Number.isFinite(m.previousClose) ? m.previousClose : null);
  return { t, c, prev };
}

const cache = new Map();
async function serieRango(simbolo, rango) {
  const cfg = RANGOS[rango];
  const key = simbolo + '|' + rango;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < cfg.ttl) return hit.data;
  const params = { interval: cfg.interval, includePrePost: 'false' };
  if (cfg.range) params.range = cfg.range;
  else {
    const ahora = Math.floor(Date.now() / 1000);
    params.period1 = String(ahora - cfg.dias * 86400);
    params.period2 = String(ahora + 86400);
  }
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(simbolo.replace(/\./g, '-')) + '?' + new URLSearchParams(params);
  const data = parsear(await fetchJson(url));
  if (cache.size > 400) cache.clear();
  cache.set(key, { t: Date.now(), data });
  return data;
}

// ---------- Inflación (INPC) interpolada día a día ----------
function indiceInpc() {
  const keys = Object.keys(INPC_MENSUAL).sort();
  if (!keys.length) return [];
  const ini = (ym) => { const [y, m] = ym.split('-').map(Number); return Date.UTC(y, m - 1, 1) / 1000; };
  const fin = (ym) => { const [y, m] = ym.split('-').map(Number); return Date.UTC(y, m, 1) / 1000; };
  const pts = [{ t: ini(keys[0]), v: 1 }];
  let acc = 1;
  keys.forEach((ym) => { acc *= 1 + INPC_MENSUAL[ym] / 100; pts.push({ t: fin(ym), v: acc }); });
  return pts;
}
function indiceEn(pts, t) {
  if (!pts.length || t < pts[0].t || t > pts[pts.length - 1].t) return null;
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i].t) {
      const A = pts[i - 1], B = pts[i];
      const f = (t - A.t) / Math.max(1, B.t - A.t);
      return Math.exp(Math.log(A.v) + f * (Math.log(B.v) - Math.log(A.v)));
    }
  }
  return null;
}

// LUMEN_FISHER_USD_V3
// Meses sin INPC publicado: se continua con el promedio geometrico de los ultimos 3 meses (solo estimacion, siempre marcada)
function extensionInpc(pts) {
  const claves = Object.keys(INPC_MENSUAL).sort().slice(-3);
  const ult = pts.length ? pts[pts.length - 1] : null;
  if (!ult || !claves.length) return null;
  const g = Math.pow(claves.reduce((a, k) => a * (1 + INPC_MENSUAL[k] / 100), 1), 1 / claves.length) - 1;
  const MES = 30.4375 * 86400;
  return { mensual: g * 100, en: (t) => ult.v * Math.pow(1 + g, (t - ult.t) / MES) };
}

// ---------- Cálculo para las gráficas de Técnico (función pura) ----------
// lotes: [{simbolo, fecha:'YYYY-MM-DD', cantidad}] · series: { SIM: { t:[seg], c:[precio] } }
function construirRango({ lotes, series, tasaHoy }) {
  const simbolos = Array.from(new Set(lotes.map((l) => l.simbolo))).filter((s) => series[s] && series[s].t.length);
  if (!simbolos.length) return { vacio: true, ts: [], series: [], portafolio: [], fisher: [], fisherDisponible: false };

  const ref = simbolos.reduce((a, s) => (series[s].t.length > series[a].t.length ? s : a), simbolos[0]);
  const T = series[ref].t, n = T.length;
  const fechas = T.map(iso);
  const hoy = fechas[n - 1];
  const anclas = anclasBCV(tasaHoy || 0, hoy);
  const bcvCache = {};
  const bcv = (f) => {
    if (bcvCache[f] === undefined) { const v = bcvEn(f, anclas); bcvCache[f] = v > 0 ? v : 1; }
    return bcvCache[f];
  };

  const precios = {};
  simbolos.forEach((s) => {
    const S = series[s]; const arr = new Array(n); let j = 0;
    for (let k = 0; k < n; k++) { while (j + 1 < S.t.length && S.t[j + 1] <= T[k]) j++; arr[k] = S.c[j]; }
    precios[s] = arr;
  });

  const primera = {};
  lotes.forEach((l) => { if (!primera[l.simbolo] || l.fecha < primera[l.simbolo]) primera[l.simbolo] = l.fecha; });
  const primeraGlobal = Object.keys(primera).reduce((m, s) => (!m || primera[s] < m ? primera[s] : m), null);
  const indiceDesde = (f) => { for (let k = 0; k < n; k++) if (fechas[k] >= f) return k; return -1; };

  const costoPromedioHasta = (sim, f) => {
    let m = 0, q = 0;
    lotes.forEach((l) => {
      if (l.simbolo === sim && l.fecha <= f) {
        const cant = Number(l.cantidad) || 0;
        const monto = Number(l.monto) > 0 ? Number(l.monto) : (Number(l.precio) > 0 ? cant * Number(l.precio) : 0);
        q += cant;
        m += monto;
      }
    });
    return q > 0 && m > 0 ? m / q : null;
  };

  const out = simbolos.map((s) => {
    let base = indiceDesde(primera[s]);
    if (base < 0 && n > 0) base = n - 1;
    const data = new Array(n).fill(null);
    if (base >= 0) {
      if (base === n - 1 && n >= 2) {
        const pxCompra = costoPromedioHasta(s, hoy) || precios[s][n - 2] || precios[s][n - 1];
        data[n - 2] = 0;
        data[n - 1] = pxCompra > 0 ? r2((precios[s][n - 1] / pxCompra - 1) * 100) : 0;
      } else {
        const b = precios[s][base];
        for (let k = base; k < n; k++) data[k] = r2((precios[s][k] / b - 1) * 100);
      }
    }
    return { ticker: s, data };
  });

  const tenencias = (f) => {
    const h = {};
    lotes.forEach((l) => { if (l.fecha <= f) h[l.simbolo] = (h[l.simbolo] || 0) + Number(l.cantidad); });
    return h;
  };
  const invertidoHasta = (f, bs) => lotes.reduce((a, l) => {
    if (l.fecha > f) return a;
    const cant = Number(l.cantidad) || 0;
    const montoUsd = Number(l.monto) > 0 ? Number(l.monto) : (Number(l.precio) > 0 ? cant * Number(l.precio) : 0);
    return a + montoUsd * (bs ? bcv(l.fecha) : 1);
  }, 0);
  const valor = (h, k, bs) => Object.keys(h).reduce((a, s) => (precios[s] ? a + h[s] * precios[s][k] * (bs ? bcv(fechas[k]) : 1) : a), 0);

  const port = new Array(n).fill(null);
  let cum = 1, iniciado = false, k0 = -1, ancladoCompraHoy = false;
  for (let k = 0; k < n; k++) {
    if (!iniciado) {
      if (valor(tenencias(fechas[k]), k) > 0) { iniciado = true; k0 = k; port[k] = 0; }
      continue;
    }
    const hp = tenencias(fechas[k - 1]);
    const vp = valor(hp, k - 1), vn = valor(hp, k);
    if (vp > 0) cum *= vn / vp;
    port[k] = r2((cum - 1) * 100);
  }
  if ((!iniciado || k0 === n - 1) && n >= 2) {
    const hHoy = tenencias(hoy);
    const vHoy = valor(hHoy, n - 1, false);
    const invHoy = invertidoHasta(hoy, false) || valor(hHoy, n - 2, false);
    if (vHoy > 0 && invHoy > 0) {
      iniciado = true;
      ancladoCompraHoy = true;
      k0 = n - 2;
      port[n - 2] = 0;
      port[n - 1] = r2((vHoy / invHoy - 1) * 100);
    }
  }

  // LUMEN_FISHER_PERIODO_V2
  // Acciones y portafolio en USD. Solo Fisher (inflacion y rendimiento real) en Bs.
  const serieValor = (bs) => {
    const val = new Array(n).fill(null), ap = new Array(n).fill(0);
    if (ancladoCompraHoy && k0 === n - 2) {
      const hHoy = tenencias(hoy);
      const inv = invertidoHasta(hoy, bs) || valor(hHoy, n - 2, bs);
      val[n - 2] = inv;
      val[n - 1] = valor(hHoy, n - 1, bs);
      return { val, ap };
    }
    if (k0 >= 0) {
      let hPrev = tenencias(fechas[k0]);
      val[k0] = valor(hPrev, k0, bs);
      for (let k = k0 + 1; k < n; k++) {
        const h = tenencias(fechas[k]);
        val[k] = valor(h, k, bs);
        ap[k] = val[k] - valor(hPrev, k, bs);   // compras nuevas (aportes)
        hPrev = h;
      }
    }
    return { val, ap };
  };
  const U = serieValor(false), B = serieValor(true);
  const gananciaEntre = (S, a, b) => {
    if (a < 0 || b < a || S.val[a] == null || S.val[b] == null) return null;
    let ap = 0;
    for (let k = a + 1; k <= b; k++) ap += S.ap[k];
    return S.val[b] - S.val[a] - ap;
  };
  const rendCadena = (S, a, b) => {
    if (a < 0 || b < a || S.val[a] == null) return null;
    let cum = 1;
    for (let k = a + 1; k <= b; k++) { const p = S.val[k - 1]; if (p > 0) cum *= (S.val[k] - S.ap[k]) / p; }
    return (cum - 1) * 100;
  };
  const ganancia = U.val.map((v, k) => (k0 >= 0 && k >= k0 ? r2(gananciaEntre(U, k0, k)) : null));

  // Ganancia o perdida en USD de cada posicion
  out.forEach((o) => {
    const s = o.ticker;
    let b = indiceDesde(primera[s]);
    if (b < 0 && n > 0) b = n - 1;
    o.ganancia = new Array(n).fill(null);
    if (b < 0) return;
    if (b === n - 1 && n >= 2) {
      const cantHoy = lotes.reduce((a, l) => (l.simbolo === s && l.fecha <= hoy ? a + Number(l.cantidad) : a), 0);
      const pxCompra = costoPromedioHasta(s, hoy) || precios[s][n - 2] || precios[s][n - 1];
      o.ganancia[n - 2] = 0;
      o.ganancia[n - 1] = r2(cantHoy * (precios[s][n - 1] - pxCompra));
      return;
    }
    const cant = (f) => lotes.reduce((a, l) => (l.simbolo === s && l.fecha <= f ? a + Number(l.cantidad) : a), 0);
    const v = (q, k) => q * precios[s][k];
    let qPrev = cant(fechas[b]);
    let ap = 0;
    const v0 = v(qPrev, b);
    o.ganancia[b] = 0;
    for (let k = b + 1; k < n; k++) {
      const q = cant(fechas[k]);
      ap += v(q - qPrev, k);
      qPrev = q;
      o.ganancia[k] = r2(v(q, k) - v0 - ap);
    }
  });

  // LUMEN_FISHER_USD_V3
  // Fisher en USD = inflacion (INPC) / devaluacion (BCV) - 1, desde el inicio de la ventana con INPC publicado o estimado.
  const pts = indiceInpc();
  const ext = extensionInpc(pts);
  const kbRaw = k0 >= 0 ? k0 : indiceDesde(primeraGlobal);
  const kb = kbRaw < 0 && n >= 2 ? n - 2 : kbRaw;
  let kF0 = -1, kF1 = -1;
  if (kb >= 0) {
    for (let k = kb; k < n; k++) {
      if (indiceEn(pts, T[k]) != null) { if (kF0 < 0) kF0 = k; kF1 = k; }
    }
  }
  const indiceAny = (k) => { const v = indiceEn(pts, T[k]); return v != null ? v : (ext ? ext.en(T[k]) : null); };
  const factorFisher = (a, b) => (indiceAny(b) / indiceAny(a)) / (bcv(fechas[b]) / bcv(fechas[a]));
  const fisher = new Array(n).fill(null);
  let estimadoDesde = -1;
  let soloEstimado = false;
  if (kF0 >= 0) {
    for (let k = kF0; k < n; k++) { const f = factorFisher(kF0, k); if (Number.isFinite(f)) fisher[k] = r2((f - 1) * 100); }
    estimadoDesde = ext && kF1 < n - 1 ? kF1 : -1;
  } else if (kb >= 0 && ext) {
    soloEstimado = true;
    kF0 = kb;
    kF1 = n - 1;
    estimadoDesde = kb;
    for (let k = kb; k < n; k++) { const f = factorFisher(kb, k); if (Number.isFinite(f)) fisher[k] = r2((f - 1) * 100); }
  }

  // Periodo completo en USD
  const periodo = k0 >= 0 ? {
    desde: ancladoCompraHoy && primeraGlobal ? primeraGlobal : fechas[k0],
    hasta: fechas[n - 1],
    rendimiento: r2(rendCadena(U, k0, n - 1)),
    ganancia: r2(gananciaEntre(U, k0, n - 1)),
    valorInicial: r2(U.val[k0]),
    valorFinal: r2(U.val[n - 1])
  } : null;

  // Rendimiento real: oficial si existe tramo INPC publicado, o estimado con promedio 3M si la compra es posterior al último INPC
  let comparacion = null;
  if (kF0 >= 0 && kF1 > kF0 && U.val[kF0] != null) {
    const fl = factorFisher(kF0, kF1);
    const R = rendCadena(U, kF0, kF1);
    const F = (fl - 1) * 100;
    let requerido = U.val[kF0] * (fl - 1);
    for (let k = kF0 + 1; k <= kF1; k++) { if (U.ap[k]) requerido += U.ap[k] * (factorFisher(k, kF1) - 1); }
    const gan = gananciaEntre(U, kF0, kF1);
    comparacion = {
      desde: ancladoCompraHoy && primeraGlobal ? primeraGlobal : fechas[kF0],
      hasta: fechas[kF1],
      moneda: 'USD',
      estimada: soloEstimado,
      rendimiento: r2(R), ganancia: r2(gan), fisher: r2(F),
      real: r2(((1 + R / 100) / (1 + F / 100) - 1) * 100),
      inflacionSupera: F > R, inflacionUsd: r2(requerido),
      realUsd: gan == null ? null : r2(gan - requerido)
    };
  }
  const mesesInpc = Object.keys(INPC_MENSUAL).sort();

  return {
    ts: T.map((x) => x * 1000), series: out, portafolio: port, fisher,
    fisherDisponible: kF0 >= 0 && kF1 > kF0, fisherEstimadoDesde: estimadoDesde,
    tasaEstimada: ext ? r2(ext.mensual) : null, hoy, desde: fechas[0],
    primeraCompra: primeraGlobal,
    ganancia, valor: U.val.map(r2), bcv: fechas.map((f) => r2(bcv(f))),
    periodo, comparacion,
    inpc: { desde: mesesInpc[0] || null, hasta: mesesInpc[mesesInpc.length - 1] || null }
  };
}

async function enLotes(items, tam, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(tam, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k]); }
  }));
}

const limites = new Map();
function excede(clave, max) {
  const now = Date.now();
  const e = limites.get(clave) || { t: now, n: 0 };
  if (now - e.t > 60000) { e.t = now; e.n = 0; }
  e.n++; limites.set(clave, e);
  return e.n > max;
}

function registrarHistorico(app, requireAuth, pool, wrap, getTasas) {
  app.get('/api/historico/:simbolo', requireAuth, wrap(async (req, res) => {
    const sim = String(req.params.simbolo || '').toUpperCase();
    if (!/^[A-Z0-9.\-]{1,10}$/.test(sim)) return res.status(400).json({ error: 'Símbolo inválido.' });
    const rango = String(req.query.rango || '1M').toUpperCase();
    if (!RANGOS[rango]) return res.status(400).json({ error: 'Rango inválido.' });
    if (excede('h' + req.user.id, 120)) return res.status(429).json({ error: 'Demasiadas consultas. Espera un momento.' });
    let S;
    try { S = await serieRango(sim, rango); }
    catch (e) { console.error('Histórico de ' + sim + ':', e.message); return res.status(502).json({ error: 'No se pudo obtener el histórico de ' + sim + ' ahora.' }); }
    if (!S.c.length) return res.status(404).json({ error: 'No hay datos de ' + sim + ' para este periodo.' });
    const base = rango === '1D' && S.prev > 0 ? S.prev : S.c[0];
    const ultimo = S.c[S.c.length - 1];
    res.set('Cache-Control', 'no-store');
    res.json({ simbolo: sim, rango, t: S.t.map((x) => x * 1000), c: S.c, base, ultimo, cambio: ultimo - base, cambioPct: (ultimo / base - 1) * 100 });
  }));

  app.get('/api/portafolios/:id/rango', requireAuth, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Portafolio inválido.' });
    const rango = String(req.query.rango || '1A').toUpperCase();
    if (!RANGOS[rango]) return res.status(400).json({ error: 'Rango inválido.' });
    if (excede('r' + req.user.id, 60)) return res.status(429).json({ error: 'Demasiadas consultas. Espera un momento.' });
    const ok = (await pool.query(`SELECT 1 FROM portafolios WHERE id=$1 AND usuario_id=$2`, [id, req.user.id])).rows.length;
    if (!ok) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    const lotes = (await pool.query(
      `SELECT simbolo, to_char(fecha_compra,'YYYY-MM-DD') AS fecha, cantidad::float8 AS cantidad,
              monto::float8 AS monto, precio_unitario::float8 AS precio
         FROM portafolio_lotes WHERE portafolio_id=$1 ORDER BY fecha_compra, simbolo, lote`, [id])).rows;
    if (!lotes.length) return res.json({ sinCompras: true });
    let tasaHoy = null;
    try { const t = await getTasas(); tasaHoy = t && t.usd > 0 ? t.usd : null; } catch (_) { tasaHoy = null; }
    const simbolos = Array.from(new Set(lotes.map((l) => l.simbolo)));
    const series = {}, sinPrecio = [];
    await enLotes(simbolos, 4, async (s) => {
      try { series[s] = await serieRango(s, rango); }
      catch (e) { console.error('Rango ' + rango + ' de ' + s + ':', e.message); sinPrecio.push(s); }
    });
    const out = construirRango({ lotes, series, tasaHoy });
    res.set('Cache-Control', 'no-store');
    res.json(Object.assign({ rango, sinPrecio }, out));
  }));
}

module.exports = { registrarHistorico, construirRango, indiceInpc, indiceEn, parsear };
