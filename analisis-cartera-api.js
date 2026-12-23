// analisis-cartera-api.js - GET /api/portafolios/:id/analisis-cartera  (LUMEN_CARTERA_IA, LUMEN_CARTERA_LOG)
// Calculo determinista + redaccion con Gemini. Cache de 24 h en memoria. No escribe en la base de datos.
// Cada fallo se registra en la terminal con su etapa y motivo (sin claves ni URLs), como en A1.
'use strict';
const crypto = require('node:crypto');
const { crearSeguimiento } = require('./rebalanceo-seguimiento');
const { analizarCartera } = require('./analisis-cartera');
const { narrar, ocultar } = require('./analisis-cartera-ia');
const { serieDiaria, enLotes, hoyUTC } = require('./analisis-api');
const { construirRango } = require('./historico-api');
const { obtenerEmpresa } = require('./finnhub-client');

const TTL_CACHE = 24 * 3600e3;
const REFRESCO_MIN = 15 * 60e3;
const ENFRIAMIENTO_FALLO = 15 * 60e3;
const ETIQUETA = '[Análisis cartera]';

function log(nivel, datos) {
  const d = Object.assign({}, datos);
  if (d.motivo) d.motivo = ocultar(d.motivo, process.env);
  console[nivel](ETIQUETA, JSON.stringify(d));
}

const cacheInd = new Map();
const errInd = new Map();
async function industriaDe(simbolo) {
  const hit = cacheInd.get(simbolo);
  if (hit && Date.now() - hit.t < hit.ttl) return hit.v;
  let v = null, ttl = 10 * 60e3;
  try { const e = await obtenerEmpresa(simbolo); v = e.industria || null; if (v) { ttl = 24 * 3600e3; errInd.delete(simbolo); } else errInd.set(simbolo, 'El perfil no trae industria.'); }
  catch (e) { v = null; errInd.set(simbolo, e.message); }
  if (cacheInd.size > 500) cacheInd.clear();
  cacheInd.set(simbolo, { t: Date.now(), v, ttl });
  return v;
}

const restarDias = (f, n) => new Date(new Date(f + 'T00:00:00Z').getTime() - n * 86400000).toISOString().slice(0, 10);
const aSerie = (s) => ({ fechas: s.bars.map((b) => b.d), cierres: s.bars.map((b) => b.c) });

function registrarAnalisisCartera(app, requireAuth, pool, wrap, getTasas) {
  const limites = new Map();
  const excede = (clave, max) => {
    const now = Date.now(), e = limites.get(clave) || { t: now, n: 0 };
    if (now - e.t > 60000) { e.t = now; e.n = 0; }
    e.n++; limites.set(clave, e);
    return e.n > max;
  };
  const cache = new Map();
  const enCurso = new Map();
  const fallos = new Map();
  const usuariosOcupados = new Set();

  async function generar({ id, p, activos, lotes, ctx }) {
    const hoy = hoyUTC();
    const desde = restarDias(hoy, 400);
    const simbolos = Array.from(new Set(lotes.map((l) => l.simbolo)));
    const series = {}, sinPrecio = [];
    ctx.etapa = 'precios';
    await enLotes(simbolos, 4, async (s) => {
      try { series[s] = await serieDiaria(s, desde); }
      catch (e) { sinPrecio.push(s); log('warn', { portafolio: id, etapa: 'precios', simbolo: s, motivo: e.message }); }
    });
    let benchmark = null;
    try { benchmark = aSerie(await serieDiaria('SPY', desde)); }
    catch (e) { log('warn', { portafolio: id, etapa: 'precios', simbolo: 'SPY', motivo: e.message + ' La beta no se calculará.' }); }

    ctx.etapa = 'seguimiento';
    const seguimiento = crearSeguimiento({ portafolio: { riesgo: Number(p.riesgo) }, activos, lotes, series, hoy });

    ctx.etapa = 'industria';
    const industrias = {};
    await Promise.all(simbolos.slice(0, 25).map(async (s) => { industrias[s] = await industriaDe(s); }));
    const sinInd = simbolos.slice(0, 25).filter((s) => !industrias[s]);
    if (sinInd.length) log('warn', { portafolio: id, etapa: 'industria', simbolos: sinInd, motivo: errInd.get(sinInd[0]) || 'Sin industria.' });

    const posiciones = [], excluidas = [];
    seguimiento.posiciones.forEach((x) => {
      if (x.invertido > 0 && x.cantidad > 0 && x.precio > 0) {
        posiciones.push({ simbolo: x.simbolo, industria: industrias[x.simbolo] || null, valor: x.cantidad * x.precio, invertido: x.invertido, estadoSeguimiento: x.estado });
      } else excluidas.push(x.simbolo);
    });
    if (excluidas.length) log('warn', { portafolio: id, etapa: 'seguimiento', simbolos: excluidas, motivo: 'Sin precio válido y reciente (máximo 7 días).' });

    ctx.etapa = 'comparacion';
    let comparacion = null;
    try {
      let tasaHoy = null;
      try { const t = await getTasas(); tasaHoy = t && t.usd > 0 ? t.usd : null; } catch (_) { tasaHoy = null; }
      const sr = {};
      simbolos.forEach((s) => { if (series[s] && series[s].bars.length) sr[s] = { t: series[s].bars.map((b) => Date.parse(b.d + 'T20:00:00Z') / 1000), c: series[s].bars.map((b) => b.c) }; });
      const rango = construirRango({ lotes: lotes.map((l) => ({ simbolo: l.simbolo, fecha: l.fecha, cantidad: l.cantidad })), series: sr, tasaHoy });
      comparacion = rango && rango.comparacion ? rango.comparacion : null;
      if (!comparacion) log('warn', { portafolio: id, etapa: 'comparacion', motivo: 'Sin tramo con INPC publicado; el filtro de desempeño quedará sin datos.' });
    } catch (e) { log('warn', { portafolio: id, etapa: 'comparacion', motivo: e.message }); }

    ctx.etapa = 'calculo';
    const perfil = { riesgo: Number(p.riesgo), periodo: p.periodo, proposito: p.motivo };
    const analisis = analizarCartera({
      perfil, posiciones, series: Object.fromEntries(Object.entries(series).map(([k, v]) => [k, aSerie(v)])), benchmark, comparacion
    });
    if (excluidas.length) analisis.limitaciones.push('Sin precio válido y reciente para: ' + excluidas.join(', ') + '. No se incluyeron en el cálculo.');
    if (sinPrecio.length) analisis.limitaciones.push('No se pudo descargar el historial de: ' + sinPrecio.join(', ') + '.');
    if (simbolos.length > 25) analisis.limitaciones.push('La industria solo se consultó para las primeras 25 acciones.');

    return { portafolioId: id, generado: new Date().toISOString(), analisis, perfil,
      fuentes: { precios: 'Yahoo Finance (cierres diarios)', industria: 'Finnhub (perfil de empresa)' } };
  }

  app.get('/api/portafolios/:id/analisis-cartera', requireAuth, wrap(async (req, res) => {
    const inicio = Date.now();
    const ctx = { etapa: 'perfil' };
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Portafolio inválido.' });
    if (excede('c' + req.user.id, 12)) return res.status(429).json({ error: 'Demasiadas consultas. Espera un momento.' });
    let p, activos, lotes;
    try {
      p = (await pool.query(
        'SELECT id, motivo, periodo, riesgo_por_accion AS riesgo FROM portafolios WHERE id=$1 AND usuario_id=$2', [id, req.user.id])).rows[0];
      if (!p) return res.status(404).json({ error: 'Portafolio no encontrado.' });
      activos = (await pool.query('SELECT simbolo, nombre, bolsa FROM portafolio_activos WHERE portafolio_id=$1 ORDER BY id', [id])).rows;
      lotes = (await pool.query(
        `SELECT simbolo, lote, to_char(fecha_compra,'YYYY-MM-DD') AS fecha, monto::float8 AS monto, cantidad::float8 AS cantidad, moneda
           FROM portafolio_lotes WHERE portafolio_id=$1 ORDER BY fecha_compra, simbolo, lote`, [id])).rows;
    } catch (e) {
      log('error', { portafolio: id, etapa: 'perfil', motivo: e.message });
      return res.status(502).json({ error: 'No se pudo leer el portafolio.', etapa: 'perfil' });
    }
    if (!lotes.length) return res.json({ sinCompras: true, portafolioId: id });
    if (lotes.some((l) => l.moneda && l.moneda !== 'USD')) {
      log('warn', { portafolio: id, etapa: 'perfil', motivo: 'Hay compras que no están en USD.' });
      return res.status(422).json({ error: 'El análisis de cartera requiere compras registradas en USD.' });
    }

    const modelo = String(process.env.GEMINI_MODEL || '').trim();
    const clave = crypto.createHash('sha256').update(JSON.stringify({
      v: 'cartera-ia-2', uid: req.user.id, id, modelo,
      perfil: [Number(p.riesgo), p.periodo, p.motivo],
      lotes: lotes.map((l) => [l.simbolo, l.lote, l.fecha, l.monto, l.cantidad])
    })).digest('hex');

    const forzar = req.query.refrescar === '1';
    const previo = cache.get(clave);
    if (previo && Date.now() - previo.t < TTL_CACHE && !(forzar && Date.now() - previo.t > REFRESCO_MIN)) {
      log('log', { portafolio: id, etapa: 'cache', motivo: 'Resultado servido desde caché (' + Math.round((Date.now() - previo.t) / 60000) + ' min).' });
      res.set('Cache-Control', 'no-store');
      return res.json(Object.assign({}, previo.payload, { desdeCache: true, guardadoHaceMin: Math.round((Date.now() - previo.t) / 60000) }));
    }
    if (enCurso.has(clave)) {
      try { const r = await enCurso.get(clave); res.set('Cache-Control', 'no-store'); return res.json(Object.assign({}, r, { desdeCache: false })); }
      catch (e) { return res.status(502).json({ error: 'El análisis en curso falló. Inténtalo de nuevo.', etapa: ctx.etapa }); }
    }
    if (usuariosOcupados.has(req.user.id)) return res.status(409).json({ error: 'Ya tienes un análisis en curso. Espera a que termine.' });

    usuariosOcupados.add(req.user.id);
    const tarea = (async () => {
      const base = await generar({ id, p, activos, lotes, ctx });
      ctx.etapa = 'redaccion';
      let narrativa = null, narrativaError = null;
      const fallo = fallos.get(clave);
      if (fallo && Date.now() - fallo < ENFRIAMIENTO_FALLO) {
        narrativaError = 'La redacción con IA falló hace poco y no se reintenta durante 15 minutos. El análisis calculado sigue siendo válido.';
        log('warn', { portafolio: id, etapa: 'redaccion', motivo: 'Omitida por enfriamiento tras un fallo reciente (15 min).' });
      } else if (base.analisis.veredicto.estado === 'no_evaluable') {
        narrativaError = 'No se solicitó redacción: el análisis no es evaluable con los datos disponibles.';
        log('warn', { portafolio: id, etapa: 'redaccion', motivo: 'Omitida: veredicto no evaluable. ' + base.analisis.veredicto.texto });
      } else {
        try { narrativa = await narrar(base.analisis, base.perfil); }
        catch (e) {
          if (fallos.size > 200) fallos.clear();
          fallos.set(clave, Date.now());
          log('warn', { portafolio: id, etapa: 'redaccion', motivo: e.message });
          narrativaError = ocultar(e.message, process.env) + ' El análisis calculado sigue siendo válido.';
        }
      }
      const payload = Object.assign({}, base, { narrativa, narrativaError, desdeCache: false });
      delete payload.perfil;
      if (narrativa) { if (cache.size > 200) cache.clear(); cache.set(clave, { t: Date.now(), payload }); }
      return payload;
    })();
    enCurso.set(clave, tarea);
    try {
      const out = await tarea;
      log('log', { portafolio: id, etapa: 'ok', veredicto: out.analisis.veredicto.estado, ia: !!out.narrativa, ms: Date.now() - inicio });
      res.set('Cache-Control', 'no-store');
      res.json(out);
    } catch (e) {
      log('error', { portafolio: id, etapa: ctx.etapa, motivo: e.message });
      res.status(502).json({ error: 'No se pudo completar el análisis (etapa: ' + ctx.etapa + ').', etapa: ctx.etapa });
    } finally { enCurso.delete(clave); usuariosOcupados.delete(req.user.id); }
  }));
}

module.exports = { registrarAnalisisCartera };
