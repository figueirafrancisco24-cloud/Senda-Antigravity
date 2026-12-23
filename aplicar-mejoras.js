// aplicar-mejoras.js — aplica todos los cambios del servidor y de la página, sin editar a mano.
// Uso (en la carpeta del proyecto):  node aplicar-mejoras.js
const fs = require('fs');
const path = require('path');

const ok = [], ya = [], fallo = [];
function leer(rel) {
  const f = path.join(__dirname, rel);
  if (!fs.existsSync(f)) { fallo.push(rel + ': no existe'); return null; }
  return { f, rel, txt: fs.readFileSync(f, 'utf8') };
}
function guardar(a, nuevo, nota) {
  if (nuevo === a.txt) return;
  if (!fs.existsSync(a.f + '.bak')) fs.writeFileSync(a.f + '.bak', a.txt);
  fs.writeFileSync(a.f, nuevo);
  a.txt = nuevo;
  ok.push(a.rel + ': ' + nota);
}
function reemplazar(a, nota, yaAplicado, buscar, poner) {
  if (!a) return;
  if (a.txt.includes(yaAplicado)) { ya.push(a.rel + ': ' + nota + ' (ya estaba)'); return; }
  const re = buscar instanceof RegExp ? buscar : null;
  const hay = re ? re.test(a.txt) : a.txt.includes(buscar);
  if (!hay) { fallo.push(a.rel + ': no encontré el texto para "' + nota + '"'); return; }
  const nuevo = re ? a.txt.replace(re, () => poner) : a.txt.split(buscar).join(poner);
  guardar(a, nuevo, nota);
}

// ---------- analisis-api.js: fechas en cada punto de las gráficas ----------
const an = leer('analisis-api.js');
reemplazar(an, 'fechas en gráfico BCV', 'fechas: [], inicio: primera',
  'const grafico = { labels: [], bcv: [], inflacion: [], portafolioUsd: [], portafolioBs: [] };',
  'const grafico = { fechas: [], inicio: primera, hoy, labels: [], bcv: [], inflacion: [], portafolioUsd: [], portafolioBs: [] };');
reemplazar(an, 'fecha por punto (BCV)', 'grafico.fechas.push(p.fecha);',
  'grafico.labels.push(p.etiqueta);',
  'grafico.labels.push(p.etiqueta);\n    grafico.fechas.push(p.fecha);');
reemplazar(an, 'fechas en gráficas de Técnico', 'fechas: pts.map((p) => p.fecha)',
  'labels: pts.map((p) => p.etiqueta),',
  'labels: pts.map((p) => p.etiqueta), fechas: pts.map((p) => p.fecha), inicio: primera, hoy,');

// ---------- portafolios-extra-api.js: columna "activo", lista y rutas inactivar/activar ----------
const ex = leer('portafolios-extra-api.js');
reemplazar(ex, 'columna activo', 'ADD COLUMN IF NOT EXISTS activo',
  /(ADD COLUMN IF NOT EXISTS nombre VARCHAR\(40\)`\);)/,
  '$1'.replace('$1', '') + 'ADD COLUMN IF NOT EXISTS nombre VARCHAR(40)`);\n    await pool.query(`ALTER TABLE portafolios ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE`);');
if (ex && !ex.txt.includes('Esquema extras')) {
  const re = /(\n    listo = true;\n  \})/;
  if (re.test(ex.txt)) guardar(ex, ex.txt.replace(re, (m) => m + "\n  asegurar().catch((e) => console.error('Esquema extras:', e.message));"), 'crear columna al iniciar');
  else fallo.push('portafolios-extra-api.js: no encontré el final de asegurar()');
}
if (ex && !ex.txt.includes('/inactivar')) {
  const ini = ex.txt.indexOf("app.get('/api/portafolios-lista'");
  const fin = ex.txt.indexOf('  // Cambiar el nombre');
  if (ini < 0 || fin < 0 || fin < ini) fallo.push('portafolios-extra-api.js: no encontré la ruta /api/portafolios-lista');
  else {
    const inicioLinea = ex.txt.lastIndexOf('\n', ini) + 1;
    const nueva = `  app.get('/api/portafolios-lista', requireAuth, wrap(async (req, res) => {
    await asegurar();
    const r = await pool.query(
      \`SELECT p.id, p.nombre, p.motivo, p.periodo, p.riesgo_por_accion AS riesgo, p.modo, p.creado_en, p.activo,
              (SELECT COUNT(*) FROM portafolio_activos a WHERE a.portafolio_id = p.id)::int AS activos,
              (SELECT COUNT(*) FROM portafolio_lotes l WHERE l.portafolio_id = p.id)::int AS lotes
         FROM portafolios p WHERE p.usuario_id = $1 ORDER BY p.creado_en DESC, p.id DESC\`, [req.user.id]);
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
    const r = await pool.query(\`UPDATE portafolios SET activo=FALSE, actualizado_en=NOW() WHERE id=$1 AND usuario_id=$2 RETURNING id\`, [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    res.json({ ok: true, id });
  }));

  app.put('/api/portafolios/:id/activar', requireAuth, wrap(async (req, res) => {
    const id = idParam(req);
    if (!id) return res.status(400).json({ error: 'Portafolio inválido.' });
    await asegurar();
    const r = await pool.query(\`UPDATE portafolios SET activo=TRUE, actualizado_en=NOW() WHERE id=$1 AND usuario_id=$2 RETURNING id\`, [id, req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Portafolio no encontrado.' });
    res.json({ ok: true, id });
  }));

`;
    guardar(ex, ex.txt.slice(0, inicioLinea) + nueva + ex.txt.slice(fin), 'lista con inactivos + rutas inactivar/activar');
  }
} else if (ex) ya.push('portafolios-extra-api.js: rutas inactivar/activar (ya estaban)');

// ---------- public/ver-portafolio.js: el botón inactiva en vez de eliminar ----------
const vp = leer('public/ver-portafolio.js');
reemplazar(vp, 'texto del botón', "'Inactivar portafolio'", "'Eliminar portafolio'", "'Inactivar portafolio'");
reemplazar(vp, 'título de confirmación', 'quieres inactivar este portafolio', 'quieres eliminar este portafolio', 'quieres inactivar este portafolio');
reemplazar(vp, 'texto de confirmación', 'quedará en la lista', /del\.querySelector\('#vpDelP'\)\.textContent = .*;/,
  "del.querySelector('#vpDelP').textContent = 'Se inactivará «' + S.etiqueta(item) + '». No se borra: quedará en la lista «Portafolios inactivos» y podrás activarlo cuando quieras.';");
reemplazar(vp, 'texto del botón Aceptar', 'Inactivando…', 'Eliminando…', 'Inactivando…');
reemplazar(vp, 'llamada a la API', "/inactivar', 'PUT'", "await api('/api/portafolios/' + item.id, 'DELETE');",
  "await api('/api/portafolios/' + item.id + '/inactivar', 'PUT');\n      if (window.TEG_INACTIVOS) window.TEG_INACTIVOS.refrescar();");

// ---------- public/portafolio-tab.js: eje de 90 días en BCV vs. inflación ----------
const pt = leer('public/portafolio-tab.js');
reemplazar(pt, 'eje de 90 días (BCV)', 'TEG_EJE', /\r?\n  \}\r?\n\r?\n  function graficoBarras\(barras\) \{/,
  "\n    if (window.TEG_EJE) window.TEG_EJE.aplicar(state.charts.ptLinea, g);\n  }\n\n  function graficoBarras(barras) {");

// ---------- public/resumen-layout.js: últimas 5 compras ----------
const rl = leer('public/resumen-layout.js');
if (rl && !rl.txt.includes('resolverId')) {
  const a = rl.txt.indexOf('let seq = 0, ultimoId = null, ultimaVez = 0;');
  const b = rl.txt.indexOf("document.addEventListener('teg:portafolio', () => cargar(true));");
  if (a < 0 || b < 0 || b < a) fallo.push('public/resumen-layout.js: no encontré el bloque de cargar()');
  else {
    const nuevo = `let seq = 0, ultimoId = null, ultimaVez = 0;
  async function resolverId() {
    for (let i = 0; i < 12; i++) {
      const S = window.TEG_SEL;
      if (S && S.id) return S.id;
      await new Promise((ok) => setTimeout(ok, 250));
    }
    try {
      const d = await api('/api/portafolios-lista');
      const p = (d.portafolios || []).find((x) => x.lotes > 0) || (d.portafolios || [])[0];
      return p ? p.id : null;
    } catch (_) { return null; }
  }
  async function cargar(forzar) {
    if (!lista) return;
    const id = await resolverId();
    const S = window.TEG_SEL;
    if (!id) { ultimoId = null; sub.textContent = 'De tu portafolio'; mensaje('Aún no tienes compras registradas', 'Cuando guardes un portafolio, aquí verás tus últimas 5 compras.'); return; }
    if (!forzar && id === ultimoId && Date.now() - ultimaVez < 4000) return;
    const tok = ++seq;
    ultimoId = id; ultimaVez = Date.now();
    const item = S && S.lista.find((p) => p.id === id);
    sub.textContent = item ? S.etiqueta(item) : 'De tu portafolio';
    try {
      const d = await api('/api/portafolios/' + id + '/ultimas-compras');
      if (tok !== seq) return;
      if (!d.items.length) { mensaje('Sin compras registradas', 'Este portafolio no tiene compras guardadas. Ábrelo en Portafolio y completa el detalle de compras.'); return; }
      lista.innerHTML = '';
      d.items.forEach((c) => {
        const row = el('div', 'rl-row');
        row.title = 'Precio unitario: ' + usd(c.precio) + ' · Lote #' + c.lote;
        row.appendChild(el('div', 'rl-tk', c.simbolo));
        const mid = el('div', 'rl-mid');
        mid.appendChild(el('div', 'rl-nombre', c.nombre));
        mid.appendChild(el('div', 'rl-fecha', fecha(c.fecha)));
        row.appendChild(mid);
        const val = el('div', 'rl-val');
        val.appendChild(el('div', 'rl-costo', usd(c.monto)));
        val.appendChild(el('div', 'rl-cant', acc(c.cantidad) + (Number(c.cantidad) === 1 ? ' acción' : ' acciones')));
        row.appendChild(val);
        lista.appendChild(row);
      });
    } catch (e) {
      if (tok !== seq) return;
      mensaje('No se pudieron cargar las compras', e.message);
    }
  }

  `;
    guardar(rl, rl.txt.slice(0, a) + nuevo + rl.txt.slice(b), 'últimas 5 compras');
  }
} else if (rl) ya.push('public/resumen-layout.js: últimas 5 compras (ya estaba)');

// ---------- public/index.html: cargar mejoras-v2.js ----------
const ih = leer('public/index.html');
if (ih && !ih.txt.includes('mejoras-v2.js')) {
  const re = /(<script[^>]*src="ver-portafolio\.js"[^>]*><\/script>)/;
  if (re.test(ih.txt)) guardar(ih, ih.txt.replace(re, '$1\n  <script src="mejoras-v2.js"></script>'), 'script mejoras-v2.js (después de ver-portafolio.js)');
  else if (ih.txt.includes('</body>')) guardar(ih, ih.txt.replace('</body>', '  <script src="mejoras-v2.js"></script>\n</body>'), 'script mejoras-v2.js (antes de </body>)');
  else fallo.push('public/index.html: no encontré dónde poner el script');
} else if (ih) ya.push('public/index.html: script mejoras-v2.js (ya estaba)');

// ---------- Archivos nuevos presentes ----------
['public/mejoras-v2.js', 'public/mejoras-v2.css'].forEach((rel) => {
  if (!fs.existsSync(path.join(__dirname, rel))) fallo.push(rel + ': falta (cópialo a la carpeta public)');
});

console.log('\n=== Aplicado ===');   ok.forEach((x) => console.log('  ✔ ' + x));
console.log('\n=== Ya estaba ===');  ya.forEach((x) => console.log('  • ' + x));
console.log('\n=== Revisar ===');    (fallo.length ? fallo : ['nada']).forEach((x) => console.log('  ! ' + x));
console.log('\nSe guardó una copia .bak de cada archivo modificado. Reinicia el servidor (npm start) y recarga con Ctrl + Shift + R.');
