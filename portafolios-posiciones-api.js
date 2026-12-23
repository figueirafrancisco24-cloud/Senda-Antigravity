// portafolios-posiciones-api.js - Reinvertir (nuevo lote) y Vender (archivar posicion). LUMEN_FICHAS_V1
// Escribe en la base de datos solo dentro de transacciones y tras confirmacion explicita del usuario en pantalla.
'use strict';
const P = require('./portafolios-api');

const TOLERANCIA_PRECIO = 0.005;          // 0,5 %: el precio mostrado en pantalla puede variar levemente
const log = (nivel, datos) => console[nivel]('[Posiciones]', JSON.stringify(datos));
const ocultar = (m) => String(m || '').replace(/(?:https?|postgresql?):\/\/\S+/gi, '[URL_OCULTA]').slice(0, 300);

function registrarPosiciones(app, requireAuth, pool, wrap) {
  const { precioEnFecha, calcularCantidad, fechaValida, fechaNoAntigua, hoyUTC, MONTO_MAX, MAX_LOTES, MAX_LOTES_POR_ACTIVO, excedeLimite } = P;
  const idParam = (req) => { const id = Number(req.params.id); return Number.isInteger(id) && id > 0 ? id : null; };
  const simboloOk = (s) => /^[A-Z0-9._\-]{1,15}$/.test(s);
  const redondear2 = (n) => Math.round(n * 100) / 100;

  // Archivo de posiciones vendidas: el historial se conserva aunque la accion salga del seguimiento
  (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS portafolio_ventas (
        id            SERIAL PRIMARY KEY,
        portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
        simbolo       VARCHAR(15) NOT NULL,
        nombre        TEXT,
        bolsa         VARCHAR(30),
        vendido_en    DATE NOT NULL,
        precio_venta  NUMERIC(18,6),
        moneda        VARCHAR(8) NOT NULL DEFAULT 'USD',
        cantidad      NUMERIC(24,8),
        costo         NUMERIC(18,2),
        ingreso       NUMERIC(18,2),
        ganancia      NUMERIC(18,2),
        lotes         JSONB NOT NULL DEFAULT '[]'::jsonb,
        creado_en     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
  })().catch((e) => log('error', { etapa: 'esquema', motivo: e.message }));

  const coincide = (real, esperado) => Math.abs(real - esperado) / real <= TOLERANCIA_PRECIO;

  // ---------- Reinvertir: agrega un lote nuevo a una accion que ya esta en el portafolio ----------
  app.post('/api/portafolios/:id/reinversiones', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    if (excedeLimite('reinvertir:' + req.user.id, 20)) return res.status(429).json({ error: 'Espera un minuto antes de repetir.' });
    const b = req.body || {};
    const simbolo = String(b.simbolo || '').trim().toUpperCase();
    const fecha = String(b.fecha || '');
    const monto = Number(b.monto), esperado = Number(b.precioConfirmado);
    if (!simboloOk(simbolo)) return res.status(400).json({ error: 'Símbolo inválido.' });
    if (!fechaValida(fecha) || !fechaNoAntigua(fecha) || fecha > hoyUTC()) return res.status(400).json({ error: 'Fecha de compra inválida.' });
    if (!Number.isFinite(monto) || monto <= 0 || monto > MONTO_MAX || Math.abs(monto * 100 - Math.round(monto * 100)) > 0.00001) return res.status(400).json({ error: 'El monto debe ser mayor que 0 y tener hasta 2 decimales.' });
    if (!Number.isFinite(esperado) || esperado <= 0) return res.status(400).json({ error: 'Falta el precio de referencia.' });

    const mio = await pool.query('SELECT id FROM portafolios WHERE id=$1 AND usuario_id=$2 AND activo=TRUE', [id, req.user.id]);
    if (!mio.rowCount) return res.status(404).json({ error: 'Portafolio no encontrado o inactivo.' });
    const existe = await pool.query('SELECT 1 FROM portafolio_activos WHERE portafolio_id=$1 AND simbolo=$2', [id, simbolo]);
    if (!existe.rowCount) return res.status(404).json({ error: simbolo + ' no está en este portafolio.' });

    let precio;
    try {
      const p = await precioEnFecha(simbolo, fecha);
      if (p.moneda !== 'USD' || !(p.precio > 0)) throw new Error('Cotización en USD no disponible.');
      precio = p.precio;
    } catch (e) {
      log('warn', { portafolio: id, etapa: 'precio', simbolo, motivo: ocultar(e.message) });
      return res.status(422).json({ error: 'No se pudo obtener el precio de ' + simbolo + ' en esa fecha. No se registró nada.' });
    }
    if (!coincide(precio, esperado)) return res.status(409).json({ error: 'El precio de referencia cambió. Revisa el nuevo valor y confirma de nuevo.', precio });
    const montoR = redondear2(monto);
    const cantidad = calcularCantidad(montoR, precio);
    if (!Number.isFinite(cantidad) || cantidad <= 0) return res.status(422).json({ error: 'Cantidad inválida.' });

    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL lock_timeout='8s'");
      const p = (await c.query('SELECT id FROM portafolios WHERE id=$1 AND usuario_id=$2 AND activo=TRUE FOR UPDATE', [id, req.user.id])).rows[0];
      const fallo = async (status, error) => { await c.query('ROLLBACK'); return res.status(status).json({ error }); };
      if (!p) return await fallo(404, 'Portafolio no encontrado o inactivo. No se registró nada.');
      if (!(await c.query('SELECT 1 FROM portafolio_activos WHERE portafolio_id=$1 AND simbolo=$2', [id, simbolo])).rowCount) return await fallo(404, simbolo + ' ya no está en este portafolio. No se registró nada.');
      const a = (await c.query('SELECT COALESCE(MAX(lote),0)::int AS maximo, COUNT(*)::int AS n FROM portafolio_lotes WHERE portafolio_id=$1 AND simbolo=$2', [id, simbolo])).rows[0];
      const total = (await c.query('SELECT COUNT(*)::int AS n FROM portafolio_lotes WHERE portafolio_id=$1', [id])).rows[0].n;
      if (a.n + 1 > MAX_LOTES_POR_ACTIVO || total + 1 > MAX_LOTES) return await fallo(400, 'Se alcanzó el máximo de compras permitido.');
      const lote = a.maximo + 1;
      if (lote > 99) return await fallo(400, 'Se alcanzó el máximo de compras permitido.');
      await c.query(`INSERT INTO portafolio_lotes(portafolio_id,simbolo,lote,fecha_compra,monto,precio_unitario,cantidad,moneda)
        VALUES($1,$2,$3,$4,$5,$6,$7,'USD')`, [id, simbolo, lote, fecha, montoR, precio, cantidad]);
      await c.query('UPDATE portafolios SET actualizado_en=NOW() WHERE id=$1', [id]);
      await c.query('COMMIT');
      log('log', { portafolio: id, etapa: 'reinversion_ok', simbolo, lote });
      pool.query('DELETE FROM rebalanceo_salud_cache WHERE portafolio_id=$1', [id]).catch(() => {}); // LUMEN_COMPACTO_V1
      pool.query('DELETE FROM rebalanceo_comparativa_cache WHERE portafolio_id=$1', [id]).catch(() => {}); // LUMEN_CANDIDATA_V1
      res.status(201).json({ ok: true, simbolo, lote, precio, cantidad, monto: montoR });
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      log('error', { portafolio: id, etapa: 'reinversion', simbolo, motivo: ocultar(e.message) });
      if (e.code === '23505') return res.status(409).json({ error: 'Otra operación registró una compra al mismo tiempo. Inténtalo de nuevo.' });
      throw e;
    } finally { c.release(); }
  }));

  // ---------- Vender: archiva la posicion y la quita del seguimiento y del analisis ----------
  app.post('/api/portafolios/:id/ventas', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    if (excedeLimite('vender:' + req.user.id, 10)) return res.status(429).json({ error: 'Espera un minuto antes de repetir.' });
    const b = req.body || {};
    const simbolo = String(b.simbolo || '').trim().toUpperCase();
    if (!simboloOk(simbolo)) return res.status(400).json({ error: 'Símbolo inválido.' });
    const mio = await pool.query('SELECT id FROM portafolios WHERE id=$1 AND usuario_id=$2 AND activo=TRUE', [id, req.user.id]);
    if (!mio.rowCount) return res.status(404).json({ error: 'Portafolio no encontrado o inactivo.' });
    const previos = (await pool.query('SELECT 1 FROM portafolio_lotes WHERE portafolio_id=$1 AND simbolo=$2 LIMIT 1', [id, simbolo])).rowCount;

    const hoy = hoyUTC();
    let precio = null;
    if (previos) {
      const esperado = Number(b.precioConfirmado);
      if (!Number.isFinite(esperado) || esperado <= 0) return res.status(400).json({ error: 'Falta el precio de referencia.' });
      try {
        const p = await precioEnFecha(simbolo, hoy);
        if (p.moneda !== 'USD' || !(p.precio > 0)) throw new Error('Cotización en USD no disponible.');
        precio = p.precio;
      } catch (e) {
        log('warn', { portafolio: id, etapa: 'precio', simbolo, motivo: ocultar(e.message) });
        return res.status(422).json({ error: 'No se pudo obtener el precio actual de ' + simbolo + '. No se vendió nada.' });
      }
      if (!coincide(precio, esperado)) return res.status(409).json({ error: 'El precio de referencia cambió. Revisa el nuevo valor y confirma de nuevo.', precio });
    }

    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL lock_timeout='8s'");
      const p = (await c.query('SELECT id FROM portafolios WHERE id=$1 AND usuario_id=$2 AND activo=TRUE FOR UPDATE', [id, req.user.id])).rows[0];
      const fallo = async (status, error) => { await c.query('ROLLBACK'); return res.status(status).json({ error }); };
      if (!p) return await fallo(404, 'Portafolio no encontrado o inactivo. No se vendió nada.');
      const activos = (await c.query('SELECT simbolo, nombre, bolsa FROM portafolio_activos WHERE portafolio_id=$1', [id])).rows;
      const activo = activos.find((x) => x.simbolo === simbolo);
      if (!activo) return await fallo(404, simbolo + ' ya no está en este portafolio. No se vendió nada.');
      if (activos.length < 2) return await fallo(409, 'No puedes vender la única acción del portafolio. Inactiva el portafolio si ya no lo usarás.');
      const lotes = (await c.query(`SELECT lote, to_char(fecha_compra,'YYYY-MM-DD') AS fecha, monto::float8 AS monto, precio_unitario::float8 AS precio, cantidad::float8 AS cantidad, moneda
        FROM portafolio_lotes WHERE portafolio_id=$1 AND simbolo=$2 ORDER BY lote FOR UPDATE`, [id, simbolo])).rows;
      if (lotes.length && precio == null) return await fallo(409, 'Cambió el detalle de compras de ' + simbolo + '. Vuelve a abrir la venta.');
      const cantidad = lotes.reduce((s, l) => s + l.cantidad, 0);
      const costo = redondear2(lotes.reduce((s, l) => s + l.monto, 0));
      const ingreso = lotes.length ? redondear2(cantidad * precio) : null;
      const ganancia = lotes.length ? redondear2(ingreso - costo) : null;
      await c.query(`INSERT INTO portafolio_ventas(portafolio_id,simbolo,nombre,bolsa,vendido_en,precio_venta,moneda,cantidad,costo,ingreso,ganancia,lotes)
        VALUES($1,$2,$3,$4,$5,$6,'USD',$7,$8,$9,$10,$11::jsonb)`,
        [id, simbolo, activo.nombre, activo.bolsa, hoy, precio, lotes.length ? cantidad : null, lotes.length ? costo : null, ingreso, ganancia, JSON.stringify(lotes)]);
      await c.query('DELETE FROM portafolio_lotes WHERE portafolio_id=$1 AND simbolo=$2', [id, simbolo]);
      await c.query('DELETE FROM portafolio_activos WHERE portafolio_id=$1 AND simbolo=$2', [id, simbolo]);
      await c.query('UPDATE portafolios SET actualizado_en=NOW() WHERE id=$1', [id]);
      await c.query('COMMIT');
      log('log', { portafolio: id, etapa: 'venta_ok', simbolo, lotes: lotes.length });
      pool.query('DELETE FROM rebalanceo_salud_cache WHERE portafolio_id=$1', [id]).catch(() => {}); // LUMEN_COMPACTO_V1
      pool.query('DELETE FROM rebalanceo_comparativa_cache WHERE portafolio_id=$1', [id]).catch(() => {}); // LUMEN_CANDIDATA_V1
      res.status(201).json({ ok: true, simbolo, vendidoEn: hoy, precio, cantidad: lotes.length ? cantidad : null, costo: lotes.length ? costo : null, ingreso, ganancia });
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      log('error', { portafolio: id, etapa: 'venta', simbolo, motivo: ocultar(e.message) });
      throw e;
    } finally { c.release(); }
  }));
}

module.exports = { registrarPosiciones };
