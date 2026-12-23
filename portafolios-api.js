// portafolios-api.js — Portafolios, modos, activos, lotes de compra y buscador de acciones
const PERIODOS = ['3-5', '5-7', '7-10'];
const RIESGOS = [15, 20, 25];
const MODOS = ['A1', 'B1'];
const MAX_ACTIVOS = 50;
const MAX_LOTES = 100;
const MAX_LOTES_POR_ACTIVO = 20;
const MONTO_MAX = 1e9;

// ---------- Validaciones ----------
function validar(body) {
  const b = body || {};
  const motivo = typeof b.motivo === 'string' ? b.motivo.trim() : '';
  const periodo = String(b.periodo || '');
  const riesgo = Number(b.riesgo);
  if (motivo.length < 5 || motivo.length > 500) return { error: 'El motivo debe tener entre 5 y 500 caracteres.' };
  if (!PERIODOS.includes(periodo)) return { error: 'Selecciona un periodo de tiempo válido.' };
  if (!RIESGOS.includes(riesgo)) return { error: 'Selecciona un riesgo a tolerar válido.' };
  return { motivo, periodo, riesgo };
}

function validarActivos(lista) {
  if (!Array.isArray(lista)) return { error: 'Lista de activos inválida.' };
  if (lista.length > MAX_ACTIVOS) return { error: 'Máximo ' + MAX_ACTIVOS + ' activos por portafolio.' };
  const vistos = new Set();
  const out = [];
  for (const a of lista) {
    const simbolo = String((a && a.simbolo) || '').trim().toUpperCase();
    if (!/^[A-Z0-9._\-]{1,15}$/.test(simbolo)) return { error: 'Símbolo inválido: ' + simbolo.slice(0, 15) };
    if (vistos.has(simbolo)) continue;
    vistos.add(simbolo);
    out.push({
      simbolo,
      nombre: String((a && a.nombre) || '').slice(0, 120),
      bolsa: String((a && a.bolsa) || '').slice(0, 30),
      moneda: String((a && a.moneda) || '').slice(0, 8)
    });
  }
  return { activos: out };
}

const hoyUTC = () => new Date().toISOString().slice(0, 10);
const fechaValida = (f) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(f + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === f;
};
// Se permite hasta mañana (UTC) para no fallar por diferencia de huso horario con Caracas
const fechaNoFutura = (f) => f <= new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const fechaNoAntigua = (f) => f >= '1990-01-01';

function validarLotes(lista, simbolosPortafolio) {
  if (!Array.isArray(lista) || !lista.length) return { error: 'Agrega al menos un lote de compra.' };
  if (lista.length > MAX_LOTES) return { error: 'Máximo ' + MAX_LOTES + ' lotes por portafolio.' };
  const permitidos = new Set(simbolosPortafolio);
  const vistos = new Set();
  const porActivo = {};
  const out = [];
  for (const l of lista) {
    const simbolo = String((l && l.simbolo) || '').trim().toUpperCase();
    if (!permitidos.has(simbolo)) return { error: 'El activo ' + simbolo.slice(0, 15) + ' no pertenece a este portafolio.' };
    const lote = Number(l.lote);
    if (!Number.isInteger(lote) || lote < 1 || lote > 99) return { error: 'Número de lote inválido en ' + simbolo + '.' };
    const key = simbolo + '#' + lote;
    if (vistos.has(key)) return { error: 'El lote ' + lote + ' de ' + simbolo + ' está repetido.' };
    vistos.add(key);
    porActivo[simbolo] = (porActivo[simbolo] || 0) + 1;
    if (porActivo[simbolo] > MAX_LOTES_POR_ACTIVO) return { error: 'Máximo ' + MAX_LOTES_POR_ACTIVO + ' lotes por activo.' };
    const fecha = String(l.fecha || '');
    if (!fechaValida(fecha)) return { error: 'Fecha inválida en ' + simbolo + ' (lote ' + lote + ').' };
    if (!fechaNoFutura(fecha)) return { error: 'La fecha de compra de ' + simbolo + ' no puede ser futura.' };
    if (!fechaNoAntigua(fecha)) return { error: 'La fecha de compra de ' + simbolo + ' es demasiado antigua.' };
    const monto = Math.round(Number(l.monto) * 100) / 100;
    if (!Number.isFinite(monto) || monto <= 0 || monto > MONTO_MAX) return { error: 'El dinero invertido en ' + simbolo + ' (lote ' + lote + ') debe ser mayor que 0.' };
    out.push({ simbolo, lote, fecha, monto });
  }
  const faltan = simbolosPortafolio.filter((s) => !porActivo[s]);
  if (faltan.length) return { error: 'Falta el detalle de compra de: ' + faltan.slice(0, 5).join(', ') + '.' };
  return { lotes: out };
}

// Dinero invertido ÷ precio unitario = cantidad de acciones (admite fracciones)
function calcularCantidad(monto, precio) {
  if (!(precio > 0)) return null;
  return Math.round((monto / precio) * 1e8) / 1e8;
}

// ---------- Utilidades de red ----------
const TIMEOUT_MS = 8000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function fetchJson(url, headers) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: Object.assign({ 'User-Agent': UA, Accept: 'application/json, text/plain, */*' }, headers || {})
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}

// ---------- Buscador de ACCIONES (solo type = stock) ----------
const CACHE_MS = 5 * 60 * 1000;
const EXCL_TYPESPECS = ['dr', 'preferred', 'right', 'warrant', 'unit'];
const BOLSAS_US = ['NASDAQ', 'NYSE', 'AMEX', 'NYSE ARCA', 'NYSE American', 'CBOE'];

const limpiar = (s) => String(s == null ? '' : s).replace(/<[^>]*>/g, '').trim();
const simboloOk = (s) => /^[A-Z0-9._\-]{1,15}$/.test(s);

function normalizarTV(resp) {
  let lista = (resp && Array.isArray(resp.symbols)) ? resp.symbols : [];
  lista = lista.filter((s) => {
    if (!s || s.type !== 'stock') return false;
    const t = Array.isArray(s.typespecs) ? s.typespecs : [];
    return !t.some((x) => EXCL_TYPESPECS.includes(x));
  });
  const prim = lista.filter((s) => s.is_primary_listing === true);
  if (prim.length) lista = prim;
  const orden = (s) => { const i = BOLSAS_US.indexOf(limpiar(s.exchange)); return i === -1 ? 99 : i; };
  lista = lista.slice().sort((a, b) => orden(a) - orden(b));
  const vistos = new Set();
  const out = [];
  for (const s of lista) {
    const simbolo = limpiar(s.symbol).toUpperCase();
    if (!simboloOk(simbolo)) continue;
    const key = simbolo + '|' + limpiar(s.exchange);
    if (vistos.has(key)) continue;
    vistos.add(key);
    out.push({ simbolo, nombre: limpiar(s.description), bolsa: limpiar(s.exchange), moneda: limpiar(s.currency_code) });
    if (out.length >= 8) break;
  }
  return out;
}

function normalizarYahoo(resp) {
  const lista = (resp && Array.isArray(resp.quotes)) ? resp.quotes : [];
  const out = [];
  for (const q of lista) {
    if (!q || q.quoteType !== 'EQUITY') continue;
    const simbolo = limpiar(q.symbol).toUpperCase();
    if (!simboloOk(simbolo)) continue;
    out.push({ simbolo, nombre: limpiar(q.shortname || q.longname), bolsa: limpiar(q.exchDisp || q.exchange), moneda: '' });
    if (out.length >= 8) break;
  }
  return out;
}

async function buscarTV(q) {
  const url = 'https://symbol-search.tradingview.com/symbol_search/v3/?' + new URLSearchParams({
    text: q, hl: '0', exchange: '', lang: 'es', search_type: 'stock', start: '0', domain: 'production'
  });
  return normalizarTV(await fetchJson(url, { Origin: 'https://www.tradingview.com', Referer: 'https://www.tradingview.com/' }));
}

async function buscarYahoo(q) {
  const url = 'https://query2.finance.yahoo.com/v1/finance/search?' + new URLSearchParams({
    q, quotesCount: '12', newsCount: '0', listsCount: '0', lang: 'es-US'
  });
  return normalizarYahoo(await fetchJson(url));
}

const cacheBusq = new Map();
async function buscarAcciones(q) {
  const key = q.toLowerCase();
  const hit = cacheBusq.get(key);
  if (hit && Date.now() - hit.t < CACHE_MS) return hit.data;
  let items = [], fuente = 'TradingView', errores = [];
  try { items = await buscarTV(q); } catch (e) { errores.push('TV: ' + e.message); }
  if (!items.length) {
    try { items = await buscarYahoo(q); fuente = 'Yahoo Finance'; } catch (e) { errores.push('Yahoo: ' + e.message); }
  }
  if (!items.length && errores.length === 2) throw new Error(errores.join(' | '));
  const data = { fuente, items };
  if (cacheBusq.size > 500) cacheBusq.clear();
  cacheBusq.set(key, { t: Date.now(), data });
  return data;
}

// ---------- Precio unitario de una acción en una fecha (cierre diario, Yahoo Finance) ----------
// Si la fecha cae en fin de semana o feriado, se usa el último cierre anterior.
function extraerPrecio(resp, fecha) {
  const res = resp && resp.chart && Array.isArray(resp.chart.result) ? resp.chart.result[0] : null;
  if (!res) throw new Error('Sin datos de precio.');
  const ts = Array.isArray(res.timestamp) ? res.timestamp : [];
  const q0 = res.indicators && res.indicators.quote && res.indicators.quote[0];
  const cierres = (q0 && Array.isArray(q0.close)) ? q0.close : [];
  let mejor = null;
  for (let i = 0; i < ts.length; i++) {
    const c = cierres[i];
    if (c == null || !Number.isFinite(c)) continue;
    const dia = new Date(ts[i] * 1000).toISOString().slice(0, 10);
    if (dia <= fecha) mejor = { fechaPrecio: dia, precio: c };
  }
  const meta = res.meta || {};
  // Para compras de hoy se prefiere la cotización más reciente
  if (fecha >= hoyUTC() && Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0) {
    const dia = Number.isFinite(meta.regularMarketTime) ? new Date(meta.regularMarketTime * 1000).toISOString().slice(0, 10) : fecha;
    mejor = { fechaPrecio: dia, precio: meta.regularMarketPrice };
  }
  if (!mejor || !(mejor.precio > 0)) throw new Error('No hay cotización en esa fecha.');
  return { precio: Math.round(mejor.precio * 1e6) / 1e6, fechaPrecio: mejor.fechaPrecio, moneda: limpiar(meta.currency) || 'USD' };
}

const cachePrecio = new Map();
async function precioEnFecha(simbolo, fecha) {
  const key = simbolo + '|' + fecha;
  const hit = cachePrecio.get(key);
  const ttl = fecha >= hoyUTC() ? 5 * 60 * 1000 : 24 * 3600 * 1000;
  if (hit && Date.now() - hit.t < ttl) return hit.data;
  const ySim = simbolo.replace(/\./g, '-');
  const base = Math.floor(new Date(fecha + 'T00:00:00Z').getTime() / 1000);
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(ySim) + '?' + new URLSearchParams({
    period1: String(base - 9 * 86400), period2: String(base + 2 * 86400), interval: '1d', events: 'history'
  });
  const data = Object.assign({ simbolo, fecha, fuente: 'Yahoo Finance' }, extraerPrecio(await fetchJson(url), fecha));
  if (cachePrecio.size > 2000) cachePrecio.clear();
  cachePrecio.set(key, { t: Date.now(), data });
  return data;
}

async function enLotes(items, tam, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(tam, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  });
  await Promise.all(workers);
  return out;
}

const limites = new Map();
function excedeLimite(clave, max) {
  const now = Date.now();
  const e = limites.get(clave) || { t: now, n: 0 };
  if (now - e.t > 60000) { e.t = now; e.n = 0; }
  e.n++;
  limites.set(clave, e);
  return e.n > max;
}

// ---------- Rutas ----------
function registrarPortafolios(app, requireAuth, pool, wrap) {
  // Las tablas se crean/actualizan solas al arrancar el servidor.
  (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS portafolios (
        id                SERIAL PRIMARY KEY,
        usuario_id        INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        motivo            TEXT NOT NULL,
        periodo           VARCHAR(10) NOT NULL,
        riesgo_por_accion SMALLINT NOT NULL,
        creado_en         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        actualizado_en    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await pool.query(`ALTER TABLE portafolios ADD COLUMN IF NOT EXISTS modo VARCHAR(4)`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS portafolio_activos (
        id            SERIAL PRIMARY KEY,
        portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
        simbolo       VARCHAR(15) NOT NULL,
        nombre        TEXT,
        bolsa         VARCHAR(30),
        moneda        VARCHAR(8),
        agregado_en   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (portafolio_id, simbolo)
      )`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS portafolio_lotes (
        id              SERIAL PRIMARY KEY,
        portafolio_id   INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
        simbolo         VARCHAR(15) NOT NULL,
        lote            SMALLINT NOT NULL,
        fecha_compra    DATE NOT NULL,
        monto           NUMERIC(18,2) NOT NULL,
        precio_unitario NUMERIC(18,6) NOT NULL,
        cantidad        NUMERIC(24,8) NOT NULL,
        moneda          VARCHAR(8),
        creado_en       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (portafolio_id, simbolo, lote)
      )`);
  })().catch((e) => console.error('Esquema portafolios:', e.message));

  const idParam = (req) => { const id = Number(req.params.id); return Number.isInteger(id) && id > 0 ? id : null; };
  const esMio = async (id, uid) => (await pool.query(`SELECT 1 FROM portafolios WHERE id=$1 AND usuario_id=$2`, [id, uid])).rows.length > 0;

  // Crear portafolio (paso 1: motivo, periodo, riesgo)
  app.post('/api/portafolios', requireAuth, wrap(async (req, res) => {
    const v = validar(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const r = await pool.query(
      `INSERT INTO portafolios(usuario_id, motivo, periodo, riesgo_por_accion) VALUES($1,$2,$3,$4) RETURNING id`,
      [req.user.id, v.motivo, v.periodo, v.riesgo]);
    res.status(201).json({ ok: true, id: r.rows[0].id });
  }));

  // Editar paso 1
  app.put('/api/portafolios/:id', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    const v = validar(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const r = await pool.query(
      `UPDATE portafolios SET motivo=$1, periodo=$2, riesgo_por_accion=$3, actualizado_en=NOW() WHERE id=$4 AND usuario_id=$5 RETURNING id`,
      [v.motivo, v.periodo, v.riesgo, id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    res.json({ ok: true, id });
  }));

  // Guardar el modo elegido (A1 = IA, B1 = ya tengo activos)
  app.put('/api/portafolios/:id/modo', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    const modo = String((req.body || {}).modo || '');
    if (!id || !MODOS.includes(modo)) return res.status(400).json({ error: 'Modo inválido.' });
    const r = await pool.query(
      `UPDATE portafolios SET modo=$1, actualizado_en=NOW() WHERE id=$2 AND usuario_id=$3 RETURNING id`, [modo, id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    res.json({ ok: true, id, modo });
  }));



  // LUMEN_ALTA_MULTIPLE_V2: activos nuevos, una primera compra por simbolo.
  app.post('/api/portafolios/:id/incorporaciones', requireAuth, wrap(async (req,res)=>{
    const id=idParam(req);
    if (!id) return res.status(400).json({error:'Portafolio inválido.'});
    if (excedeLimite('incorporar:'+req.user.id,10)) return res.status(429).json({error:'Espera un minuto antes de repetir.'});
    const entradas=req.body?.compras;
    if (!Array.isArray(entradas) || !entradas.length || entradas.length>MAX_ACTIVOS) {
      return res.status(400).json({error:'Selecciona entre 1 y '+MAX_ACTIVOS+' activos nuevos.'});
    }
    const propietario=await pool.query('SELECT id FROM portafolios WHERE id=$1 AND usuario_id=$2 AND activo=TRUE',[id,req.user.id]);
    if (!propietario.rowCount) return res.status(404).json({error:'Portafolio no encontrado o inactivo.'});
    const vistos=new Set(); const preparados=[];
    for (const entrada of entradas) {
      const validacion=validarActivos([entrada?.activo]);
      if (validacion.error || validacion.activos.length!==1) return res.status(400).json({error:validacion.error || 'Activo inválido.'});
      const activo=validacion.activos[0];
      const fecha=String(entrada.fecha || '');const monto=Number(entrada.monto);const esperado=Number(entrada.precioConfirmado);
      if (vistos.has(activo.simbolo)) return res.status(400).json({error:'Activo repetido: '+activo.simbolo});
      vistos.add(activo.simbolo);
      if ('lote' in entrada || 'lotes' in entrada) return res.status(400).json({error:'El primer lote se asigna automáticamente. No se admiten recompras.'});
      if (!fechaValida(fecha) || !fechaNoAntigua(fecha) || fecha>hoyUTC() ||
        !Number.isFinite(monto) || monto<=0 || monto>MONTO_MAX ||
        Math.abs(monto*100-Math.round(monto*100))>0.00001 || !Number.isFinite(esperado) || esperado<=0) {
        return res.status(400).json({error:'Revisa fecha, monto y precio de '+activo.simbolo+'.'});
      }
      preparados.push({activo,fecha,monto:Math.round(monto*100)/100,esperado});
    }
    const previos=(await pool.query(`SELECT simbolo FROM portafolio_activos WHERE portafolio_id=$1
      UNION SELECT simbolo FROM portafolio_lotes WHERE portafolio_id=$1`,[id])).rows;
    const repetidos=previos.filter(x=>vistos.has(x.simbolo)).map(x=>x.simbolo);
    if (repetidos.length) return res.status(409).json({error:'Ya registrados: '+repetidos.join(', ')+'. No se guardó ningún activo.'});
    let calculados;
    try {
      calculados=await enLotes(preparados,4,async x=>{
        const p=await precioEnFecha(x.activo.simbolo,x.fecha);
        if (p.moneda!=='USD' || !Number.isFinite(p.precio) || p.precio<=0) throw new Error('Cotización USD no disponible para '+x.activo.simbolo+'.');
        if (Math.abs(p.precio-x.esperado)>0.000001) throw new Error('Cambió el precio de '+x.activo.simbolo+'. Actualiza la referencia y confirma nuevamente.');
        const cantidad=calcularCantidad(x.monto,p.precio);
        if (!Number.isFinite(cantidad) || cantidad<=0) throw new Error('Cantidad inválida para '+x.activo.simbolo+'.');
        return {...x,precio:p.precio,cantidad};
      });
    } catch(e) { return res.status(422).json({error:e.message+' No se guardó ningún activo.'}); }
    const c=await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL lock_timeout='8s'");
      await c.query('LOCK TABLE portafolio_activos, portafolio_lotes IN SHARE ROW EXCLUSIVE MODE');
      const p=(await c.query('SELECT id,activo FROM portafolios WHERE id=$1 AND usuario_id=$2 FOR UPDATE',[id,req.user.id])).rows[0];
      const fallo=async(status,error)=>{await c.query('ROLLBACK');return res.status(status).json({error});};
      if (!p || !p.activo) return await fallo(404,'Portafolio no encontrado o inactivo. No se guardó nada.');
      const activos=(await c.query('SELECT simbolo FROM portafolio_activos WHERE portafolio_id=$1',[id])).rows;
      const lotes=(await c.query('SELECT simbolo FROM portafolio_lotes WHERE portafolio_id=$1',[id])).rows;
      const existentes=new Set([...activos,...lotes].map(x=>x.simbolo));
      const duplicados=[...vistos].filter(x=>existentes.has(x));
      if (duplicados.length) return await fallo(409,'Ya registrados: '+duplicados.join(', ')+'. No se guardó ningún activo.');
      if (activos.length+calculados.length>MAX_ACTIVOS || lotes.length+calculados.length>MAX_LOTES) return await fallo(400,'Se supera el límite de activos o compras del portafolio.');
      for (const x of calculados) {
        const a=x.activo;
        await c.query('INSERT INTO portafolio_activos(portafolio_id,simbolo,nombre,bolsa,moneda) VALUES($1,$2,$3,$4,$5)',[id,a.simbolo,a.nombre,a.bolsa,'USD']);
        await c.query(`INSERT INTO portafolio_lotes(portafolio_id,simbolo,lote,fecha_compra,monto,precio_unitario,cantidad,moneda)
          VALUES($1,$2,1,$3,$4,$5,$6,'USD')`,[id,a.simbolo,x.fecha,x.monto,x.precio,x.cantidad]);
      }
      await c.query('UPDATE portafolios SET actualizado_en=NOW() WHERE id=$1',[id]);
      await c.query('COMMIT');
      res.status(201).json({ok:true,id,total:calculados.length,simbolos:calculados.map(x=>x.activo.simbolo)});
    } catch(e) {
      await c.query('ROLLBACK').catch(()=>{});
      if (e.code==='23505') return res.status(409).json({error:'Un activo ya está registrado. No se guardó ningún activo.'});
      throw e;
    } finally {c.release();}
  }));

  // Guardar la lista de activos (reemplaza la lista completa; descarta lotes de activos quitados)
  app.put('/api/portafolios/:id/activos', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    const v = validarActivos((req.body || {}).activos);
    if (v.error) return res.status(400).json({ error: v.error });
    if (!(await esMio(id, req.user.id))) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM portafolio_activos WHERE portafolio_id=$1`, [id]);
      for (const a of v.activos) {
        await client.query(
          `INSERT INTO portafolio_activos(portafolio_id, simbolo, nombre, bolsa, moneda) VALUES($1,$2,$3,$4,$5)`,
          [id, a.simbolo, a.nombre, a.bolsa, a.moneda]);
      }
      await client.query(`DELETE FROM portafolio_lotes WHERE portafolio_id=$1 AND NOT (simbolo = ANY($2::text[]))`,
        [id, v.activos.map((a) => a.simbolo)]);
      await client.query(`UPDATE portafolios SET actualizado_en=NOW() WHERE id=$1`, [id]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    finally { client.release(); }
    res.json({ ok: true, id, total: v.activos.length });
  }));

  // Guardar los lotes de compra. El precio y la cantidad de acciones se calculan AQUÍ (no se confía en el navegador).
  app.put('/api/portafolios/:id/lotes', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    if (!(await esMio(id, req.user.id))) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    const simbolos = (await pool.query(`SELECT simbolo FROM portafolio_activos WHERE portafolio_id=$1 ORDER BY id`, [id])).rows.map((r) => r.simbolo);
    if (!simbolos.length) return res.status(400).json({ error: 'Primero agrega los activos del portafolio.' });
    const v = validarLotes((req.body || {}).lotes, simbolos);
    if (v.error) return res.status(400).json({ error: v.error });

    let calculados;
    try {
      calculados = await enLotes(v.lotes, 6, async (l) => {
        const p = await precioEnFecha(l.simbolo, l.fecha);
        return Object.assign({}, l, { precio: p.precio, moneda: p.moneda, cantidad: calcularCantidad(l.monto, p.precio) });
      });
    } catch (e) {
      console.error('Precio de lotes:', e.message);
      return res.status(502).json({ error: 'No se pudo obtener el precio de alguna acción. Inténtalo de nuevo en un momento.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM portafolio_lotes WHERE portafolio_id=$1`, [id]);
      for (const c of calculados) {
        await client.query(
          `INSERT INTO portafolio_lotes(portafolio_id, simbolo, lote, fecha_compra, monto, precio_unitario, cantidad, moneda) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [id, c.simbolo, c.lote, c.fecha, c.monto, c.precio, c.cantidad, c.moneda]);
      }
      await client.query(`UPDATE portafolios SET actualizado_en=NOW() WHERE id=$1`, [id]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    finally { client.release(); }
    res.json({ ok: true, id, total: calculados.length });
  }));

  // Contexto completo de un portafolio (lo que más adelante se enviará a la IA)
  app.get('/api/portafolios/:id', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    const p = (await pool.query(
      `SELECT id, motivo, periodo, riesgo_por_accion AS riesgo, modo, creado_en, actualizado_en FROM portafolios WHERE id=$1 AND usuario_id=$2`,
      [id, req.user.id])).rows[0];
    if (!p) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    const activos = (await pool.query(
      `SELECT simbolo, nombre, bolsa, moneda FROM portafolio_activos WHERE portafolio_id=$1 ORDER BY agregado_en`, [id])).rows;
    const lotes = (await pool.query(
      `SELECT simbolo, lote, fecha_compra, monto::float8 AS monto, precio_unitario::float8 AS precio, cantidad::float8 AS cantidad, moneda
         FROM portafolio_lotes WHERE portafolio_id=$1 ORDER BY simbolo, lote`, [id])).rows;
    const pos = {};
    for (const l of lotes) {
      const x = pos[l.simbolo] || (pos[l.simbolo] = { simbolo: l.simbolo, monto: 0, cantidad: 0 });
      x.monto += l.monto; x.cantidad += l.cantidad;
    }
    const posiciones = Object.values(pos).map((x) => ({
      simbolo: x.simbolo, monto: Math.round(x.monto * 100) / 100, cantidad: x.cantidad,
      precioPromedio: x.cantidad > 0 ? Math.round((x.monto / x.cantidad) * 1e6) / 1e6 : null
    }));
    res.json({ portafolio: p, activos, lotes, posiciones });
  }));

  app.get('/api/portafolios', requireAuth, wrap(async (req, res) => {
    const r = await pool.query(
      `SELECT id, motivo, periodo, riesgo_por_accion AS riesgo, modo, creado_en FROM portafolios WHERE usuario_id=$1 ORDER BY creado_en DESC`,
      [req.user.id]);
    res.json({ portafolios: r.rows });
  }));

  // Buscador con autocompletado (solo acciones)
  app.get('/api/activos/buscar', requireAuth, async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 40);
    if (!q) return res.json({ fuente: null, items: [] });
    if (excedeLimite('b' + req.user.id, 90)) return res.status(429).json({ error: 'Demasiadas búsquedas. Espera un momento.' });
    try { res.set('Cache-Control', 'no-store'); res.json(await buscarAcciones(q)); }
    catch (e) { console.error('Búsqueda de acciones:', e.message); res.status(502).json({ error: 'No se pudo buscar acciones ahora.' }); }
  });

  // Precio unitario de una acción en una fecha (solo lectura en pantalla)
  app.get('/api/activos/precio', requireAuth, async (req, res) => {
    const simbolo = String(req.query.simbolo || '').trim().toUpperCase();
    const fecha = String(req.query.fecha || '');
    if (!simboloOk(simbolo)) return res.status(400).json({ error: 'Símbolo inválido.' });
    if (!fechaValida(fecha) || !fechaNoFutura(fecha) || !fechaNoAntigua(fecha)) return res.status(400).json({ error: 'Fecha inválida.' });
    if (excedeLimite('p' + req.user.id, 150)) return res.status(429).json({ error: 'Demasiadas consultas. Espera un momento.' });
    try { res.set('Cache-Control', 'no-store'); res.json(await precioEnFecha(simbolo, fecha)); }
    catch (e) { console.error('Precio de ' + simbolo + ':', e.message); res.status(502).json({ error: 'No se pudo obtener el precio de ' + simbolo + ' en esa fecha.' }); }
  });
}

module.exports = {
  registrarPortafolios, validar, validarActivos, validarLotes, calcularCantidad,
  normalizarTV, normalizarYahoo, extraerPrecio,
  // LUMEN_FICHAS_V1
  precioEnFecha, fechaValida, fechaNoAntigua, hoyUTC, MONTO_MAX, MAX_LOTES, MAX_LOTES_POR_ACTIVO, excedeLimite
};
