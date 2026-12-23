// aplicar-rangos.js — Aplica los cambios pedidos (rangos 1D…3A, composición, lotes, textos)
// Uso (en la carpeta del proyecto):  node aplicar-rangos.js
const fs = require('fs');
const path = require('path');
const ok = [], fallo = [];

function leer(rel) {
  const f = path.join(__dirname, rel);
  if (!fs.existsSync(f)) { fallo.push(rel + ': no existe'); return null; }
  return { f, rel, txt: fs.readFileSync(f, 'utf8') };
}
function guardar(a, nuevo, nota) {
  if (nuevo === a.txt) return;
  if (!fs.existsSync(a.f + '.bak6')) fs.writeFileSync(a.f + '.bak6', a.txt);
  fs.writeFileSync(a.f, nuevo);
  a.txt = nuevo;
  ok.push(a.rel + ': ' + nota);
}
function cambiar(a, buscar, poner, nota, yaEsta) {
  if (!a) return;
  if (yaEsta && a.txt.includes(yaEsta)) { ok.push(a.rel + ': ya estaba aplicado (' + nota + ')'); return; }
  const nuevo = typeof buscar === 'string' ? a.txt.replace(buscar, poner) : a.txt.replace(buscar, poner);
  if (nuevo === a.txt) { fallo.push(a.rel + ': no encontré el texto para «' + nota + '»'); return; }
  guardar(a, nuevo, nota);
}

['historico-api.js', 'public/rangos.js', 'public/rangos.css'].forEach((rel) => {
  if (!fs.existsSync(path.join(__dirname, rel))) fallo.push(rel + ': copia este archivo a esa ruta antes de ejecutar el script');
});

// 1) Servidor: registrar las nuevas rutas
const srv = leer('server.js');
if (srv) {
  cambiar(srv, "const { registrarExtras } = require('./portafolios-extra-api');",
    "const { registrarExtras } = require('./portafolios-extra-api');\nconst { registrarHistorico } = require('./historico-api');",
    'importar historico-api', "require('./historico-api')");
  cambiar(srv, 'registrarExtras(app, requireAuth, pool, wrap);',
    'registrarExtras(app, requireAuth, pool, wrap);\nregistrarHistorico(app, requireAuth, pool, wrap, getTasas);',
    'registrar rutas de histórico', 'registrarHistorico(app');
}

// 2) Página: cargar rangos.js
const idx = leer('public/index.html');
if (idx) cambiar(idx, '<script src="navegacion-persistente.js"></script>',
  '<script src="rangos.js"></script>\n  <script src="navegacion-persistente.js"></script>', 'cargar rangos.js', 'src="rangos.js"');

// 3) Pestaña "Composición (ejemplo)" -> "Composición"
const pt = leer('public/portafolio-tab.js');
if (pt) cambiar(pt, "'Composición (ejemplo)'", "'Composición'", 'quitar «(ejemplo)»', "el('button', 'ptab', 'Composición')");

// 4) Activos y compras: quitar la línea resumen bajo el nombre y contar lotes por momento de compra
const vp = leer('public/ver-portafolio.js');
if (vp) {
  cambiar(vp, /^[ \t]*nm\.appendChild\(el\('div', 'vp-tk-sum'.*\n/m,
    "      if (!ls.length) nm.appendChild(el('div', 'vp-tk-sum', 'Sin compras registradas'));\n",
    'quitar resumen bajo el nombre de la acción', "if (!ls.length) nm.appendChild(el('div', 'vp-tk-sum'");
  cambiar(vp, "res.appendChild(tile('Lotes de compra', String(lotes.length)));",
    "res.appendChild(tile('Lotes de compra', String(new Set(lotes.map((l) => String(l.fecha_compra).slice(0, 10))).size)));",
    'lotes = momentos de compra', 'new Set(lotes.map((l) => String(l.fecha_compra)');
}
const mj = leer('public/mejoras-v2.js');
if (mj) cambiar(mj, "r.appendChild(tile('Lotes de compra', String(lotes.length)));",
  "r.appendChild(tile('Lotes de compra', String(new Set(lotes.map((l) => String(l.fecha_compra || l.fecha).slice(0, 10))).size)));",
  'lotes = momentos de compra (portafolio inactivo)', 'new Set(lotes.map((l) => String(l.fecha_compra || l.fecha)');
const an = leer('analisis-api.js');
if (an) cambiar(an, 'lotes: lotesOrd.length,', 'lotes: new Set(lotesOrd.map((l) => l.fecha)).size,',
  'lotes = momentos de compra (informe)', 'lotes: new Set(lotesOrd.map');

console.log('\n=== Aplicado ===');  ok.forEach((x) => console.log('  ✔ ' + x));
console.log('\n=== Revisar ===');   (fallo.length ? fallo : ['nada']).forEach((x) => console.log('  ! ' + x));
console.log('\nReinicia el servidor (Ctrl + C y luego npm start) y recarga con Ctrl + Shift + R.');
