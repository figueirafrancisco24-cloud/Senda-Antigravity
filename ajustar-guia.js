// ajustar-guia.js — Guía de la gráfica más corta y colocada arriba de "Calendario de Earnings"
// Uso (en la carpeta del proyecto):  node ajustar-guia.js
const fs = require('fs');
const path = require('path');

const NUEVO_BLOQUE = String.raw`/* ========== 3) Guía breve: Rendimiento real vs. Fisher ========== */
  esperar(() => document.getElementById('tecRealCard'), () => {
    const real = document.getElementById('tecRealCard');
    if (document.getElementById('fxCard')) return;
    const card = el('div', 'card tec-card'); card.id = 'fxCard';
    const head = el('div', 'card-head'); const hd = el('div');
    hd.appendChild(el('h2', null, 'Guía de la gráfica'));
    hd.appendChild(el('div', 'muted small', 'Cómo leer Rendimiento real vs. Fisher'));
    head.appendChild(hd); card.appendChild(head);

    const leyenda = el('div', 'fx-legend');
    const item = (clase, titulo, texto) => {
      const r = el('div', 'fx-leg-item');
      r.appendChild(el('span', 'fx-sw ' + clase));
      const t = el('div'); t.appendChild(el('b', null, titulo)); t.appendChild(el('span', null, texto));
      r.appendChild(t); leyenda.appendChild(r);
    };
    item('is-line', 'Línea verde', 'Tu portafolio, en bolívares.');
    item('is-dash', 'Línea naranja punteada', 'Fisher: la inflación.');
    item('is-axis', 'Eje horizontal', 'Tiempo, con marcas cada 90 días.');
    card.appendChild(leyenda);

    const sec = (titulo, texto, fisher) => {
      const s = el('div', 'fx-sec'); const t = el('h3', 'fx-t');
      t.appendChild(el('span', 'fx-dot' + (fisher ? ' is-fisher' : ''))); t.appendChild(document.createTextNode(titulo));
      s.appendChild(t); s.appendChild(el('p', 'fx-p', texto));
      card.appendChild(s);
    };
    sec('Rendimiento total', 'Cuánto creció tu dinero en bolívares: suma el precio de tus acciones y la subida del dólar.');
    sec('Fisher (inflación)', 'Cuánto subieron los precios desde tu primera compra. Es la meta mínima a superar.', true);
    sec('Rendimiento real', 'Lo que ganaste de verdad: (1 + total) ÷ (1 + inflación) − 1.');

    const ej = el('div', 'fx-sec fx-ej'); const ejBox = el('div'); ej.appendChild(ejBox); card.appendChild(ej);
    real.insertAdjacentElement('afterend', card);

    const leer = (k) => {
      const n = real.querySelector('[data-k="' + k + '"]'); if (!n) return null;
      const v = parseFloat(n.textContent.replace(/[^0-9,+\-.]/g, '').replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(v) ? v : null;
    };
    const p = (v) => (v < 0 ? '-' : '+') + num(Math.abs(v), 2) + '%';
    function ejemplo() {
      const nom = leer('nominal'), fis = leer('fisher'), rea = leer('real');
      ejBox.innerHTML = '';
      if (nom == null || fis == null || rea == null) { ejBox.appendChild(el('p', 'fx-p', 'Tu ejemplo aparecerá cuando el BCV publique la inflación del mes de tu primera compra.')); return; }
      ejBox.appendChild(el('p', 'fx-p', 'Con tus números: ' + p(nom) + ' total y ' + p(fis) + ' de inflación dan ' + p(rea) + ' real. '
        + (rea > 0 ? 'Tu portafolio le gana a la inflación.' : rea < 0 ? 'Tu portafolio pierde poder de compra.' : 'Apenas sigue a la inflación.')
        + ' Verde por encima de naranja = ganas.'));
    }
    let pend = false;
    new MutationObserver(() => { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; ejemplo(); }); })
      .observe(real, { subtree: true, childList: true, characterData: true });
    ejemplo();
  });

  `;

const CSS_NUEVO = `
/* ajuste-guia-v5: guía corta (3 columnas) y orden de las tarjetas de Técnico */
#tecChartCard { order: 1; }
#tecRebalCard { order: 2; }
#tecRealCard  { order: 3; }
#fxCard       { order: 4; }
#tecEarnCard  { order: 5; }
#fxCard { grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 28px; }
#fxCard > .fx-legend { grid-template-columns: repeat(3, minmax(0, 1fr)); padding-bottom: 8px; }
#fxCard > .fx-sec { padding: 12px 0; }
#fxCard > .fx-ej { grid-column: 1 / -1; margin: 4px 0 0; }
#fxCard .fx-p { margin: 0; }
@media (max-width: 900px) { #fxCard, #fxCard > .fx-legend { grid-template-columns: 1fr; } }
`;

const ok = [], fallo = [];
function archivo(rel) {
  const f = path.join(__dirname, rel);
  if (!fs.existsSync(f)) { fallo.push(rel + ': no existe'); return null; }
  return { f, rel, txt: fs.readFileSync(f, 'utf8') };
}
function guardar(a, nuevo, nota) {
  if (!fs.existsSync(a.f + '.bak4')) fs.writeFileSync(a.f + '.bak4', a.txt);
  fs.writeFileSync(a.f, nuevo);
  ok.push(a.rel + ': ' + nota);
}

const js = archivo('public/mejoras-v2.js');
if (js) {
  if (js.txt.includes('Guía breve')) ok.push('public/mejoras-v2.js: la guía breve ya estaba aplicada');
  else {
    const a = js.txt.indexOf('/* ========== 3)');
    const b = js.txt.indexOf('/* ========== 4)');
    if (a < 0 || b < 0 || b < a) fallo.push('public/mejoras-v2.js: no encontré los marcadores del bloque 3');
    else guardar(js, js.txt.slice(0, a) + NUEVO_BLOQUE + js.txt.slice(b), 'guía más corta');
  }
}
const css = archivo('public/mejoras-v2.css');
if (css) {
  if (css.txt.includes('ajuste-guia-v5')) ok.push('public/mejoras-v2.css: ya estaba actualizado');
  else guardar(css, css.txt + CSS_NUEVO, 'guía en 3 columnas y orden de tarjetas');
}

console.log('\n=== Aplicado ===');  ok.forEach((x) => console.log('  ✔ ' + x));
console.log('\n=== Revisar ===');   (fallo.length ? fallo : ['nada']).forEach((x) => console.log('  ! ' + x));
console.log('\nRecarga la página con Ctrl + Shift + R (no hace falta reiniciar el servidor).');
