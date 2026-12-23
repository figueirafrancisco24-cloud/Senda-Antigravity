// portafolios-extra-api.js — Nombre editable, eliminar portafolio, lista numerada y últimas compras
const MAX_NOMBRE = 40;

function validarNombre(v) {
  const t = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length > MAX_NOMBRE) return { error: 'El nombre puede tener hasta ' + MAX_NOMBRE + ' caracteres.' };
  return { nombre: t.length ? t : null }; // vacío = volver al nombre por defecto ("Portafolio N")
}

// Un portafolio confirmado tiene al menos un lote de compra registrado.
// Elegir modo o seleccionar activos no confirma una compra.
// Los registros sin compras son borradores.
function numerar(rows) {
  let numero = rows.filter(r => Number(r.lotes) > 0).length;

  return rows.map(r => {
    const borrador = Number(r.lotes) === 0;

    return {
      ...r,
      borrador,
      estado: borrador ? 'borrador' : 'con_compras',
      numero: borrador ? null : numero--
    };
  });
}

function registrarExtras(app, requireAuth, pool, wrap) {
  let listo = false;
  async function asegurar() {
    if (listo) return;
    await pool.query(`ALTER TABLE portafolios ADD COLUMN IF NOT EXISTS nombre VARCHAR(40)`);
        await pool.query(`ALTER TABLE portafolios ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE`);
    listo = true;
  }
    asegurar().catch((e) => console.error('Esquema extras:', e.message));
  const idParam = (req) => { const id = Number(req.params.id); return Number.isInteger(id) && id > 0 ? id : null; };

  // Lista de portafolios del usuario (los que alimentan el selector de las 4 pestañas)
        app.get('/api/portafolios-lista', requireAuth, wrap(async (req, res) => {
    await asegurar();
    const r = await pool.query(
      `SELECT p.id, p.nombre, p.motivo, p.periodo, p.riesgo_por_accion AS riesgo, p.modo, p.creado_en, p.activo,
              (SELECT COUNT(*) FROM portafolio_activos a WHERE a.portafolio_id = p.id)::int AS activos,
              (SELECT COUNT(*) FROM portafolio_lotes l WHERE l.portafolio_id = p.id)::int AS lotes
         FROM portafolios p WHERE p.usuario_id = $1 ORDER BY p.creado_en DESC, p.id DESC`, [req.user.id]);
    const todos = numerar(r.rows);
    res.set('Cache-Control', 'no-store');
    res.json({
      portafolios: todos.filter((p) => p.activo),
      inactivos: todos.filter((p) => !p.activo),
      borradores: todos.filter((p) => p.borrador && p.activo).length
    });
  }));

    app.put('/api/portafolios/:id/inactivar', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    await asegurar();
    const r = await pool.query(`UPDATE portafolios SET activo=FALSE, actualizado_en=NOW() WHERE id=$1 AND usuario_id=$2 RETURNING id`, [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    res.json({ ok: true, id });
  }));

  app.put('/api/portafolios/:id/activar', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    await asegurar();
    const r = await pool.query(`UPDATE portafolios SET activo=TRUE, actualizado_en=NOW() WHERE id=$1 AND usuario_id=$2 RETURNING id`, [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    res.json({ ok: true, id });
  }));

  // Cambiar el nombre
  app.put('/api/portafolios/:id/nombre', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    const v = validarNombre((req.body || {}).nombre);
    if (v.error) return res.status(400).json({ error: v.error });
    await asegurar();
    const r = await pool.query(`UPDATE portafolios SET nombre=$1, actualizado_en=NOW() WHERE id=$2 AND usuario_id=$3 RETURNING id`, [v.nombre, id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    res.json({ ok: true, id, nombre: v.nombre });
  }));

  // Eliminar (también se borran sus activos y lotes por ON DELETE CASCADE). Es permanente.
  app.delete('/api/portafolios/:id', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    const r = await pool.query(`DELETE FROM portafolios WHERE id=$1 AND usuario_id=$2 RETURNING id`, [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    res.json({ ok: true, id });
  }));

  // Las 5 últimas compras (por fecha de compra)
  app.get('/api/portafolios/:id/ultimas-compras', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    const r = await pool.query(
      `SELECT l.simbolo, COALESCE(NULLIF(a.nombre, ''), l.simbolo) AS nombre, l.lote,
              to_char(l.fecha_compra, 'YYYY-MM-DD') AS fecha, l.monto::float8 AS monto,
              l.precio_unitario::float8 AS precio, l.cantidad::float8 AS cantidad
         FROM portafolio_lotes l
         JOIN portafolios p ON p.id = l.portafolio_id AND p.usuario_id = $2
         LEFT JOIN portafolio_activos a ON a.portafolio_id = l.portafolio_id AND a.simbolo = l.simbolo
        WHERE l.portafolio_id = $1
        ORDER BY l.fecha_compra DESC, l.id DESC LIMIT 5`, [id, req.user.id]);
    res.set('Cache-Control', 'no-store');
    res.json({ items: r.rows });
  }));
}

module.exports = { registrarExtras, validarNombre, numerar };
