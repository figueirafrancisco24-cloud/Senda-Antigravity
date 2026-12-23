// ajustar-fisher.js — gráfica Rendimiento real vs. Fisher a todo el ancho + Guía en un cuadro aparte debajo
// Uso (en la carpeta del proyecto):  node ajustar-fisher.js
const fs = require('fs');
const path = require('path');

const CSS_NUEVO = `
/* ajuste-fisher-v4: gráfica a todo el ancho y guía en cuadro aparte */
#tecRealCard, #fxCard { grid-column: 1 / -1; }
#tecRealCard .tec-canvas { height: 380px; }
#fxCard { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 40px; align-content: start; }
#fxCard > .card-head, #fxCard > .fx-legend, #fxCard > .fx-nota { grid-column: 1 / -1; }
#fxCard > .fx-legend { grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px 28px; }
#fxCard > .fx-sec:last-of-type { grid-column: 1 / -1; }
@media (max-width: 900px) { #fxCard { grid-template-columns: 1fr; } }
`;

const ok = [], fallo = [];
function archivo(rel) {
  const f = path.join(__dirname, rel);
  if (!fs.existsSync(f)) { fallo.push(rel + ': no existe'); return null; }
  return { f, rel, txt: fs.readFileSync(f, 'utf8') };
}
function guardar(a, nuevo, nota) {
  if (!fs.existsSync(a.f + '.bak3')) fs.writeFileSync(a.f + '.bak3', a.txt);
  fs.writeFileSync(a.f, nuevo);
  ok.push(a.rel + ': ' + nota);
}

const css = archivo('public/mejoras-v2.css');
if (css) {
  if (css.txt.includes('ajuste-fisher-v4')) ok.push('public/mejoras-v2.css: ya estaba actualizado');
  else guardar(css, css.txt + CSS_NUEVO, 'gráfica a todo el ancho y guía debajo');
}

const js = archivo('public/mejoras-v2.js');
if (js) {
  if (js.txt.includes('stepSize: 90')) ok.push('public/mejoras-v2.js: marcas de 90 días ya estaban actualizadas');
  else {
    const re = /afterBuildTicks: \(sc\) => \{[\s\S]*?\},\s*\n(\s*)ticks: \{ color: '#5b6472', maxRotation: 0, autoSkip: false, font: \{ family: 'JetBrains Mono', size: 11 \}, callback: \(v\) => \(v >= max \? 'Hoy' : corta\(sumar\(inicio, v\)\)\) \}/;
    if (!re.test(js.txt)) fallo.push('public/mejoras-v2.js: no encontré el bloque de marcas del eje X');
    else {
      const nuevo = js.txt.replace(re, (m, sp) =>
        "ticks: { color: '#5b6472', maxRotation: 0, autoSkip: false, stepSize: 90, font: { family: 'JetBrains Mono', size: 11 }, " +
        "callback: (v) => (v >= max ? 'Hoy' : (v > 0 && max - v < 20 ? '' : corta(sumar(inicio, v)))) }");
      guardar(js, nuevo, 'marcas del eje X cada 90 días sin solaparse');
    }
  }
}

console.log('\n=== Aplicado ===');  ok.forEach((x) => console.log('  ✔ ' + x));
console.log('\n=== Revisar ===');   (fallo.length ? fallo : ['nada']).forEach((x) => console.log('  ! ' + x));
console.log('\nRecarga la página con Ctrl + Shift + R (no hace falta reiniciar el servidor).');
