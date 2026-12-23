// analisis-api.js — Análisis del portafolio: BCV vs inflación vs portafolio, crecimiento por acción, informe,
// y datos de la pestaña Técnico (acciones vs Fisher, rebalanceo, rendimiento real y calendario de earnings)
const { INPC_MENSUAL, BCV_CIERRES, FUENTES } = require('./datos-economicos');
// LUMEN_SEGUIMIENTO_V1
const { crearSeguimiento } = require('./rebalanceo-seguimiento');

const TIMEOUT_MS = 9000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const r2 = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);

// ---------- Fechas ----------
const hoyUTC = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10); // fecha de hoy en Caracas
const ultimoDia = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const mesAnterior = (ym) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 7); };
const dias = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
const sumarDias = (f, n) => new Date(new Date(f + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const etiquetaMes = (ym) => MES[Number(ym.slice(5, 7)) - 1];
const etiquetaDia = (f) => f.slice(8, 10) + '/' + f.slice(5, 7);

// ---------- BCV en cualquier fecha (interpolación entre cierres de mes; hoy = tasa en vivo) ----------
function anclasBCV(tasaHoy, hoy) {
  const a = Object.keys(BCV_CIERRES).sort().map((k) => ({ d: ultimoDia(k), v: BCV_CIERRES[k] }));
  if (tasaHoy > 0 && a.length && hoy > a[a.length - 1].d) a.push({ d: hoy, v: tasaHoy });
  return a;
}
function bcvEn(fecha, anclas) {
  if (!anclas.length) return null;
  if (fecha <= anclas[0].d) return anclas[0].v;
  const ult = anclas[anclas.length - 1];
  if (fecha >= ult.d) return ult.v;
  for (let i = 0; i < anclas.length - 1; i++) {
    const A = anclas[i], B = anclas[i + 1];
    if (fecha >= A.d && fecha <= B.d) {
      const t = dias(A.d, fecha) / Math.max(1, dias(A.d, B.d));
      return Math.exp(Math.log(A.v) + t * (Math.log(B.v) - Math.log(A.v)));
    }
  }
  return ult.v;
}

// ---------- Cálculo principal (función pura, fácil de probar) ----------
// lotes: [{simbolo, lote, fecha:'YYYY-MM-DD', monto, precio, cantidad}]
// series: { SIM: { bars:[{d:'YYYY-MM-DD', c:number}], actual:number|null } }
function calcular({ portafolio, activos, lotes, series, tasaHoy, hoy }) {
  hoy = hoy || hoyUTC();
  const anclas = anclasBCV(tasaHoy, hoy);
  const bcvBase = BCV_CIERRES['2025-12'];
  const lotesOrd = lotes.slice().sort((a, b) => a.fecha.localeCompare(b.fecha));
  const primera = lotesOrd.length ? lotesOrd[0].fecha : null;

  const precioEn = (sim, fecha) => {
    const s = series[sim];
    if (fecha >= hoy && s && s.actual > 0) return s.actual;
    if (s && s.bars && s.bars.length) {
      let px = null;
      for (const b of s.bars) { if (b.d <= fecha) px = b.c; else break; }
      if (px != null) return px;
    }
    let p = null;
    for (const l of lotesOrd) { if (l.simbolo === sim && l.fecha <= fecha) p = l.precio; }
    return p;
  };
  const investidoHasta = (f) => lotesOrd.filter((l) => l.fecha <= f).reduce((a, l) => a + l.monto, 0);
  const cantidadesHasta = (f, sim) => {
    const acc = {};
    for (const l of lotesOrd) { if (l.fecha <= f && (!sim || l.simbolo === sim)) acc[l.simbolo] = (acc[l.simbolo] || 0) + l.cantidad; }
    return acc;
  };
  const valorEn = (f, sim) => {
    let v = 0;
    const acc = cantidadesHasta(f, sim);
    for (const s of Object.keys(acc)) { const px = precioEn(s, f); if (px > 0) v += acc[s] * px; }
    return v;
  };
  const invertidoBsHasta = (f, sim) => lotesOrd.filter((l) => l.fecha <= f && (!sim || l.simbolo === sim)).reduce((a, l) => a + l.monto * bcvEn(l.fecha, anclas), 0);

  // ----- Meses publicados y línea de tiempo -----
  const mesesBCV = Object.keys(BCV_CIERRES).sort().filter((k) => k >= '2026-01');
  const ultimoMes = mesesBCV.length ? mesesBCV[mesesBCV.length - 1] : null;
  const puntos = [{ etiqueta: 'Dic', fecha: ultimoDia('2025-12'), ym: '2025-12' }];
  mesesBCV.forEach((ym) => puntos.push({ etiqueta: etiquetaMes(ym), fecha: ultimoDia(ym), ym }));
  if (ultimoMes && hoy > ultimoDia(ultimoMes)) puntos.push({ etiqueta: 'Hoy', fecha: hoy, ym: hoy.slice(0, 7), hoy: true });

  // Inflación acumulada encadenada
  let acumInpc = 1;
  const inflAcum = {};
  inflAcum['2025-12'] = 0;
  Object.keys(INPC_MENSUAL).sort().forEach((ym) => { acumInpc *= 1 + INPC_MENSUAL[ym] / 100; inflAcum[ym] = (acumInpc - 1) * 100; });

    const grafico = { fechas: [], inicio: primera, hoy, labels: [], bcv: [], inflacion: [], portafolioUsd: [], portafolioBs: [] };
  puntos.forEach((p) => {
    grafico.labels.push(p.etiqueta);
        grafico.fechas.push(p.fecha);
    const b = p.hoy ? (tasaHoy > 0 ? tasaHoy : null) : BCV_CIERRES[p.ym];
    grafico.bcv.push(b ? r2((b / bcvBase - 1) * 100) : null);
    grafico.inflacion.push(!p.hoy && inflAcum[p.ym] != null ? r2(inflAcum[p.ym]) : null);
    const inv = investidoHasta(p.fecha);
    if (inv > 0) {
      const val = valorEn(p.fecha);
      grafico.portafolioUsd.push(r2((val / inv - 1) * 100));
      const invBs = invertidoBsHasta(p.fecha);
      const bPt = bcvEn(p.fecha, anclas);
      grafico.portafolioBs.push(invBs > 0 && bPt ? r2(((val * bPt) / invBs - 1) * 100) : null);
    } else { grafico.portafolioUsd.push(null); grafico.portafolioBs.push(null); }
  });

  // ----- Variación mensual: inflación vs devaluación BCV vs portafolio -----
  const mensual = { labels: [], inflacion: [], bcv: [], portafolio: [], parcialUltimo: false };
  const mesesGraf = mesesBCV.slice();
  const mesHoy = hoy.slice(0, 7);
  if (ultimoMes && mesHoy > ultimoMes) mesesGraf.push(mesHoy);
  mesesGraf.forEach((ym) => {
    const parcial = ym === mesHoy && (!BCV_CIERRES[ym]);
    const s = ultimoDia(mesAnterior(ym));
    const e = parcial ? hoy : ultimoDia(ym);
    mensual.labels.push(etiquetaMes(ym) + (parcial ? '*' : ''));
    if (parcial) mensual.parcialUltimo = true;
    mensual.inflacion.push(INPC_MENSUAL[ym] != null ? INPC_MENSUAL[ym] : null);
    const bS = bcvEn(s, anclas), bE = bcvEn(e, anclas);
    mensual.bcv.push(bS && bE ? r2((bE / bS - 1) * 100) : null);
    const Vs = valorEn(s);
    const F = lotesOrd.filter((l) => l.fecha > s && l.fecha <= e).reduce((a, l) => a + l.monto, 0);
    const base = Vs + F;
    mensual.portafolio.push(base > 0 ? r2(((valorEn(e) - Vs - F) / base) * 100) : null);
  });

  // ----- Crecimiento por acción -----
  const barras = [];
  (activos.length ? activos.map((a) => a.simbolo) : Array.from(new Set(lotesOrd.map((l) => l.simbolo)))).forEach((sim) => {
    const ls = lotesOrd.filter((l) => l.simbolo === sim);
    if (!ls.length) return;
    const invertido = ls.reduce((a, l) => a + l.monto, 0);
    const cantidad = ls.reduce((a, l) => a + l.cantidad, 0);
    const px = precioEn(sim, hoy);
    const valor = px > 0 ? cantidad * px : null;
    barras.push({
      simbolo: sim, invertido: r2(invertido), cantidad, precioActual: px,
      valor: r2(valor), ganancia: valor == null ? null : r2(valor - invertido),
      rendimiento: valor == null ? null : r2((valor / invertido - 1) * 100)
    });
  });

  // ----- Informe -----
  const invertido = lotesOrd.reduce((a, l) => a + l.monto, 0);
  const valorActual = valorEn(hoy);
  const rUsd = invertido > 0 ? valorActual / invertido - 1 : null;
  const invBs = invertidoBsHasta(hoy);
  const bHoy = tasaHoy > 0 ? tasaHoy : bcvEn(hoy, anclas);
  const rBs = invBs > 0 && bHoy ? (valorActual * bHoy) / invBs - 1 : null;
  const bcvPonderado = invertido > 0 ? invBs / invertido : null;
  const devDesdeCompras = bcvPonderado && bHoy ? bHoy / bcvPonderado - 1 : null;

  const inflDesde = (ymDesde) => {
    if (!ultimoMes || ymDesde > ultimoMes) return null;
    let f = 1;
    Object.keys(INPC_MENSUAL).sort().forEach((ym) => { if (ym >= ymDesde) f *= 1 + INPC_MENSUAL[ym] / 100; });
    return f - 1;
  };
  const inflPeriodo = primera ? inflDesde(primera.slice(0, 7)) : null;
  const real = rBs != null && inflPeriodo != null ? (1 + rBs) / (1 + inflPeriodo) - 1 : null;

  const conRend = barras.filter((b) => b.rendimiento != null);
  const mejor = conRend.slice().sort((a, b) => b.rendimiento - a.rendimiento)[0] || null;
  const peor = conRend.slice().sort((a, b) => a.rendimiento - b.rendimiento)[0] || null;
  const limite = portafolio.riesgo;
  const fuera = conRend.filter((b) => b.rendimiento <= -limite).map((b) => ({ simbolo: b.simbolo, rendimiento: b.rendimiento }));

  const informe = {
    primeraCompra: primera, lotes: new Set(lotesOrd.map((l) => l.fecha)).size, activos: barras.length,
    invertido: r2(invertido), valorActual: r2(valorActual),
    ganancia: r2(valorActual - invertido), rendimientoUsd: r2(rUsd == null ? null : rUsd * 100),
    rendimientoBs: r2(rBs == null ? null : rBs * 100),
    devaluacionDesdeCompras: r2(devDesdeCompras == null ? null : devDesdeCompras * 100),
    inflacionPeriodo: r2(inflPeriodo == null ? null : inflPeriodo * 100),
    rendimientoReal: r2(real == null ? null : real * 100),
    superaInflacion: real == null ? null : real > 0,
    inflacionAnio: ultimoMes ? r2(inflAcum[ultimoMes]) : null,
    devaluacionAnio: bHoy ? r2((bHoy / bcvBase - 1) * 100) : null,
    mesInflacion: ultimoMes ? etiquetaMes(ultimoMes) : null,
    tasaHoy: tasaHoy || null,
    mejor, peor, limiteRiesgo: limite, fueraDeLimite: fuera
  };

  // ================= Datos de la pestaña TÉCNICO =================
  // Línea de tiempo desde la primera compra: fecha de compra → cierres de mes → hoy
  const tec = { accionesVsFisher: null, rendimientoReal: null, rebalanceo: [] };
  if (primera) {
    const pts = [{ fecha: primera, etiqueta: primera === hoy ? 'Hoy' : etiquetaDia(primera), ym: primera.slice(0, 7), inicio: true }];
    mesesBCV.forEach((ym) => { const f = ultimoDia(ym); if (f > primera && f < hoy) pts.push({ fecha: f, etiqueta: etiquetaMes(ym), ym }); });
    if (hoy > primera) pts.push({ fecha: hoy, etiqueta: 'Hoy', ym: hoy.slice(0, 7), hoy: true });

    const ymPrimera = primera.slice(0, 7);
    // Fisher: inflación acumulada desde el mes de la primera compra (solo meses ya publicados)
    const fisherSerie = pts.map((p) => {
      if (p.inicio) return 0;
      if (p.hoy) return null;
      const v = inflDesde(ymPrimera);
      if (v == null) return null;
      let f = 1;
      Object.keys(INPC_MENSUAL).sort().forEach((ym) => { if (ym >= ymPrimera && ym <= p.ym) f *= 1 + INPC_MENSUAL[ym] / 100; });
      return r2((f - 1) * 100);
    });

    const rendBs = (f, sim) => {
      const inv = invertidoBsHasta(f, sim);
      if (!(inv > 0)) return null;
      const b = bcvEn(f, anclas);
      return r2(((valorEn(f, sim) * b) / inv - 1) * 100);
    };
    const simbolos = barras.map((b) => b.simbolo);
    tec.accionesVsFisher = {
            labels: pts.map((p) => p.etiqueta), fechas: pts.map((p) => p.fecha), inicio: primera, hoy,
      series: simbolos.map((s) => ({ ticker: s, data: pts.map((p) => rendBs(p.fecha, s)) })),
      fisher: fisherSerie
    };
    tec.rendimientoReal = {
      nominal: informe.rendimientoBs, real: informe.rendimientoReal, fisher: informe.inflacionPeriodo,
            labels: pts.map((p) => p.etiqueta), fechas: pts.map((p) => p.fecha), inicio: primera, hoy,
      portafolio: pts.map((p) => rendBs(p.fecha, null)),
      fisherSerie
    };

    const seguimiento = crearSeguimiento({ portafolio, activos, lotes, series, hoy });
    tec.seguimiento = seguimiento;
    tec.rebalanceo = seguimiento.items;
  }

  return { grafico, mensual, barras, informe, tecnico: tec };
}

// ---------- Red ----------
async function fetchJson(url, headers, ms) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), ms || TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: Object.assign({ 'User-Agent': UA, Accept: 'application/json, text/plain, */*' }, headers || {}) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}

function parsearSerie(resp) {
  const res = resp && resp.chart && Array.isArray(resp.chart.result) ? resp.chart.result[0] : null;
  if (!res) throw new Error('Sin datos.');
  const ts = Array.isArray(res.timestamp) ? res.timestamp : [];
  const q0 = res.indicators && res.indicators.quote && res.indicators.quote[0];
  const cierres = (q0 && Array.isArray(q0.close)) ? q0.close : [];
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const c = cierres[i];
    if (c == null || !Number.isFinite(c)) continue;
    bars.push({ d: new Date(ts[i] * 1000).toISOString().slice(0, 10), c });
  }
  const meta = res.meta || {};
  const actual = Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : (bars.length ? bars[bars.length - 1].c : null);
  const tienePrecioMeta = Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0;
  const fechaMeta = Number.isFinite(meta.regularMarketTime) && meta.regularMarketTime > 0
    ? new Date(meta.regularMarketTime * 1000).toISOString().slice(0, 10) : null;
  const fechaActual = tienePrecioMeta ? fechaMeta : (bars.length ? bars[bars.length - 1].d : null);
  return { bars, actual, fechaActual };
}

const cacheSeries = new Map();
async function serieDiaria(simbolo, desde) {
  const key = simbolo + '|' + desde;
  const hit = cacheSeries.get(key);
  if (hit && Date.now() - hit.t < 15 * 60 * 1000) return hit.data;
  const p1 = Math.floor(new Date(desde + 'T00:00:00Z').getTime() / 1000);
  const p2 = Math.floor(Date.now() / 1000) + 2 * 86400;
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(simbolo.replace(/\./g, '-')) + '?' +
    new URLSearchParams({ period1: String(p1), period2: String(p2), interval: '1d', events: 'history' });
  const data = parsearSerie(await fetchJson(url));
  if (cacheSeries.size > 300) cacheSeries.clear();
  cacheSeries.set(key, { t: Date.now(), data });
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

// ---------- Calendario de earnings (Finnhub trimestre completo + respaldo Nasdaq) ----------
const VENTANA_EARNINGS_DIAS = 100;
const MOMENTO = {
  'time-pre-market': 'Antes de la apertura',
  'time-after-hours': 'Después del cierre',
  'time-not-supplied': 'Horario por confirmar',
  bmo: 'Antes de la apertura',
  amc: 'Después del cierre',
  dmh: 'Durante la sesión'
};
const normSim = (s) => String(s || '').toUpperCase().replace(/[.\-\/]/g, '');

function parsearEps(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? r2(v) : null;
  const t = String(v).trim();
  if (!t || t === 'N/A') return null;
  const neg = t.includes('(') || t.startsWith('-');
  const n = Number(t.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

function normalizarNasdaq(resp) {
  const rows = resp && resp.data && Array.isArray(resp.data.rows) ? resp.data.rows : [];
  return rows.map((r) => ({ simbolo: normSim(r.symbol), momento: MOMENTO[r.time] || 'Horario por confirmar', eps: parsearEps(r.epsForecast) }));
}

const cacheEarn = new Map();
const cacheEarnFinnhub = new Map();

async function earningsFinnhubSimbolo(simbolo, desde, hasta) {
  const key = (process.env.FINNHUB_API_KEY || '').trim();
  if (!key) return null;
  const cacheKey = `${simbolo}|${desde}|${hasta}`;
  const hit = cacheEarnFinnhub.get(cacheKey);
  if (hit && Date.now() - hit.t < 6 * 3600 * 1000) return hit.item;

  const url = 'https://finnhub.io/api/v1/calendar/earnings?' + new URLSearchParams({
    from: desde,
    to: hasta,
    symbol: simbolo,
    token: key
  });
  const resp = await fetchJson(url, {}, 7000);
  const lista = Array.isArray(resp && resp.earningsCalendar) ? resp.earningsCalendar : [];
  const futuros = lista
    .filter((x) => x && typeof x.date === 'string' && x.date >= desde)
    .sort((a, b) => a.date.localeCompare(b.date));
  const prox = futuros[0] || null;
  const item = prox ? {
    ticker: simbolo,
    fecha: prox.date,
    momento: MOMENTO[String(prox.hour || '').toLowerCase()] || 'Horario por confirmar',
    epsEst: parsearEps(prox.epsEstimate)
  } : null;
  if (cacheEarnFinnhub.size > 200) cacheEarnFinnhub.clear();
  cacheEarnFinnhub.set(cacheKey, { t: Date.now(), item });
  return item;
}

async function filasDelDia(fecha) {
  const hit = cacheEarn.get(fecha);
  if (hit && Date.now() - hit.t < 6 * 3600 * 1000) return hit.rows;
  const resp = await fetchJson('https://api.nasdaq.com/api/calendar/earnings?date=' + fecha,
    { Origin: 'https://www.nasdaq.com', Referer: 'https://www.nasdaq.com/market-activity/earnings' }, 6000);
  const rows = normalizarNasdaq(resp);
  if (cacheEarn.size > 180) cacheEarn.clear();
  cacheEarn.set(fecha, { t: Date.now(), rows });
  return rows;
}

// Busca en el próximo trimestre (100 días) la fecha de resultados de cada acción
async function calendarioEarnings(simbolos, hoy) {
  const unicos = Array.from(new Set(simbolos));
  const hasta = sumarDias(hoy, VENTANA_EARNINGS_DIAS);
  const encontrados = new Map();
  let fallos = 0, ok = 0;

  // 1) Consulta rápida por símbolo en Finnhub (cubre todo el trimestre de una vez)
  if ((process.env.FINNHUB_API_KEY || '').trim()) {
    await enLotes(unicos, 5, async (s) => {
      try {
        const it = await earningsFinnhubSimbolo(s, hoy, hasta);
        ok++;
        if (it) encontrados.set(s, it);
      } catch (_) {
        fallos++;
      }
    });
  }

  // 2) Respaldo con Nasdaq para cualquier acción que aún no tenga fecha
  const faltantes = unicos.filter((s) => !encontrados.has(s));
  if (faltantes.length) {
    const buscados = new Map(faltantes.map((s) => [normSim(s), s]));
    const fechas = [];
    for (let i = 0; i <= 65; i++) {
      const f = sumarDias(hoy, i);
      const dow = new Date(f + 'T00:00:00Z').getUTCDay();
      if (dow !== 0 && dow !== 6) fechas.push(f);
    }
    for (let i = 0; i < fechas.length; i += 6) {
      const lote = fechas.slice(i, i + 6);
      const res = await Promise.all(lote.map((f) => filasDelDia(f).then((rows) => ({ f, rows })).catch(() => null)));
      res.forEach((r) => {
        if (!r) { fallos++; return; }
        ok++;
        r.rows.forEach((row) => {
          const orig = buscados.get(row.simbolo);
          if (orig && !encontrados.has(orig)) encontrados.set(orig, { ticker: orig, fecha: r.f, momento: row.momento, epsEst: row.eps });
        });
      });
      if (i === 0 && ok === 0) throw new Error('El calendario de resultados no respondió.');
      if (faltantes.every((s) => encontrados.has(s))) break;
    }
  }

  const items = Array.from(encontrados.values()).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const sinFecha = unicos.filter((s) => !encontrados.has(s));
  return { items, sinFecha, fallos };
}

const limites = new Map();
function excede(clave, max) {
  const now = Date.now();
  const e = limites.get(clave) || { t: now, n: 0 };
  if (now - e.t > 60000) { e.t = now; e.n = 0; }
  e.n++; limites.set(clave, e);
  return e.n > max;
}

// ---------- Rutas ----------
function registrarAnalisis(app, requireAuth, pool, wrap, getTasas) {
  // Lista de portafolios del usuario, con cuántos activos y lotes tiene cada uno
  app.get('/api/mis-portafolios', requireAuth, wrap(async (req, res) => {
    const r = await pool.query(
      `SELECT p.id, p.motivo, p.periodo, p.riesgo_por_accion AS riesgo, p.modo, p.creado_en,
              (SELECT COUNT(*) FROM portafolio_activos a WHERE a.portafolio_id = p.id)::int AS activos,
              (SELECT COUNT(*) FROM portafolio_lotes l WHERE l.portafolio_id = p.id)::int AS lotes
         FROM portafolios p WHERE p.usuario_id = $1 ORDER BY p.creado_en DESC`, [req.user.id]);
    res.json({ portafolios: r.rows });
  }));

  app.get('/api/portafolios/:id/analisis', requireAuth, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Portafolio inválido.' });
    if (excede('a' + req.user.id, 40)) return res.status(429).json({ error: 'Demasiadas consultas. Espera un momento.' });

    const p = (await pool.query(
      `SELECT id, motivo, periodo, riesgo_por_accion AS riesgo, modo FROM portafolios WHERE id=$1 AND usuario_id=$2`, [id, req.user.id])).rows[0];
    if (!p) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    const activos = (await pool.query(`SELECT simbolo, nombre, bolsa FROM portafolio_activos WHERE portafolio_id=$1 ORDER BY id`, [id])).rows;
    const lotes = (await pool.query(
      `SELECT simbolo, lote, to_char(fecha_compra,'YYYY-MM-DD') AS fecha, monto::float8 AS monto, precio_unitario::float8 AS precio, cantidad::float8 AS cantidad
         FROM portafolio_lotes WHERE portafolio_id=$1 ORDER BY fecha_compra, simbolo, lote`, [id])).rows;
    if (!lotes.length) return res.json({ sinCompras: true, portafolio: p });

    let tasaHoy = null;
    try { const t = await getTasas(); tasaHoy = t && t.usd > 0 ? t.usd : null; } catch (_) { tasaHoy = null; }

    const simbolos = Array.from(new Set(lotes.map((l) => l.simbolo)));
    const minFecha = lotes.reduce((m, l) => (l.fecha < m ? l.fecha : m), '2025-11-20');
    const desde = new Date(new Date(minFecha + 'T00:00:00Z').getTime() - 9 * 86400000).toISOString().slice(0, 10);
    const series = {};
    const sinPrecio = [];
    await enLotes(simbolos, 4, async (s) => {
      try { series[s] = await serieDiaria(s, desde); }
      catch (e) { console.error('Serie de ' + s + ':', e.message); sinPrecio.push(s); }
    });

    const out = calcular({ portafolio: p, activos, lotes, series, tasaHoy, hoy: hoyUTC() });
    res.set('Cache-Control', 'no-store');
    res.json(Object.assign({
      portafolio: p, fuentes: Object.assign({ precios: 'Yahoo Finance (cierres diarios)' }, FUENTES),
      sinPrecio, generado: new Date().toISOString()
    }, out));
  }));

  // Calendario de earnings de las acciones del portafolio (se pide aparte porque tarda más)
  app.get('/api/portafolios/:id/earnings', requireAuth, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Portafolio inválido.' });
    if (excede('e' + req.user.id, 12)) return res.status(429).json({ error: 'Demasiadas consultas. Espera un momento.' });
    const ok = (await pool.query(`SELECT 1 FROM portafolios WHERE id=$1 AND usuario_id=$2`, [id, req.user.id])).rows.length;
    if (!ok) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    const simbolos = (await pool.query(
      `SELECT DISTINCT simbolo FROM (
         SELECT simbolo FROM portafolio_activos WHERE portafolio_id=$1
         UNION
         SELECT simbolo FROM portafolio_lotes WHERE portafolio_id=$1
       ) s ORDER BY simbolo`, [id])).rows.map((r) => r.simbolo);
    if (!simbolos.length) return res.json({ items: [], sinFecha: [] });
    try {
      const out = await calendarioEarnings(simbolos, hoyUTC());
      res.set('Cache-Control', 'no-store');
      res.json(Object.assign({ fuente: 'Finnhub / Nasdaq (calendario trimestral)', ventanaDias: VENTANA_EARNINGS_DIAS }, out));
    } catch (e) {
      console.error('Earnings:', e.message);
      res.status(502).json({ error: 'No se pudo obtener el calendario de resultados ahora.' });
    }
  }));
}

module.exports = { serieDiaria, enLotes, hoyUTC, registrarAnalisis, calcular, bcvEn, anclasBCV, parsearSerie, normalizarNasdaq, parsearEps, calendarioEarnings };
