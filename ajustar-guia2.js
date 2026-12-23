// ajustar-guia2.js — Calendario de Earnings debajo de la Guía (mismo ancho) + Guía con un poco más de información
// Uso (en la carpeta del proyecto):  node ajustar-guia2.js
const fs = require('fs');
const path = require('path');

const NUEVO_BLOQUE = String.raw`/* ========== 3) Guía con pasos: Rendimiento real vs. Fisher ========== */
  esperar(() => document.getElementById('tecRealCard'), () => {
    const real = document.getElementById('tecRealCard');
    if (document.getElementById('fxCard')) return;
    const card = el('div', 'card tec-card'); card.id = 'fxCard';
    const head = el('div', 'card-head'); const hd = el('div');
    hd.appendChild(el('h2', null, 'Guía de la gráfica'));
    hd.appendChild(el('div', 'muted small', 'Cómo leer Rendimiento real vs. Fisher, paso a paso'));
    head.appendChild(hd); card.appendChild(head);

    const leyenda = el('div', 'fx-legend');
    const item = (clase, titulo, texto) => {
      const r = el('div', 'fx-leg-item');
      r.appendChild(el('span', 'fx-sw ' + clase));
      const t = el('div'); t.appendChild(el('b', null, titulo)); t.appendChild(el('span', null, texto));
      r.appendChild(t); leyenda.appendChild(r);
    };
    item('is-line', 'Línea verde', 'Tu portafolio, medido en bolívares.');
    item('is-dash', 'Línea naranja punteada', 'Fisher: cuánto subieron los precios.');
    item('is-axis', 'Eje horizontal', 'El tiempo, con una marca cada 90 días.');
    item('is-axis', 'Eje vertical', 'Porcentaje acumulado desde tu primera compra.');
    card.appendChild(leyenda);

    const sec = (titulo, textos, fisher) => {
      const s = el('div', 'fx-sec'); const t = el('h3', 'fx-t');
      t.appendChild(el('span', 'fx-dot' + (fisher ? ' is-fisher' : ''))); t.appendChild(document.createTextNode(titulo));
      s.appendChild(t); textos.forEach((x) => s.appendChild(el('p', 'fx-p', x)));
      card.appendChild(s);
    };
    sec('Rendimiento total', [
      'Cuánto creció tu dinero, en bolívares, desde que compraste.',
      'Tiene dos motores: el precio de tus acciones y la subida del dólar (tasa del BCV).'
    ]);
    sec('Fisher (inflación)', [
      'Cuánto subieron los precios en ese mismo tiempo. Es la meta mínima.',
      'Si tu dinero crece menos que esto, compras menos que antes.'
    ], true);
    sec('Rendimiento real', [
      'Lo que ganaste de verdad, ya descontada la inflación.',
      'Fórmula: (1 + total) ÷ (1 + inflación) − 1. Positivo = ganas poder de compra; negativo = lo pierdes.'
    ]);

    const pasos = el('div', 'fx-steps');
    [['Mira dónde termina la línea verde.', 'Ese es tu rendimiento total.'],
     ['Compárala con la naranja.', 'Es lo que subieron los precios.'],
     ['¿Verde arriba o abajo?', 'Arriba: ganas poder de compra. Abajo: lo pierdes.']].forEach((x, i) => {
      const s = el('div', 'fx-step'); s.appendChild(el('span', 'fx-step-n', String(i + 1)));
      const t = el('div'); t.appendChild(el('b', null, x[0])); t.appendChild(el('span', null, x[1]));
      s.appendChild(t); pasos.appendChild(s);
    });
    card.appendChild(pasos);

    const ej = el('div', 'fx-sec fx-ej'); const ejBox = el('div'); ej.appendChild(ejBox); card.appendChild(ej);
    card.appendChild(el('p', 'fx-nota', 'La línea naranja termina antes de «Hoy» porque el BCV publica la inflación de cada mes con retraso. Información educativa, no asesoría de inversión.'));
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
      ejBox.appendChild(el('p', 'fx-p', 'Con tus números: tu dinero creció ' + p(nom) + ' y los precios subieron ' + p(fis) + '. Resultado real: ' + p(rea) + '. '
        + (rea > 0 ? 'Tu portafolio le gana a la inflación.' : rea < 0 ? 'Tu portafolio pierde poder de compra.' : 'Tu portafolio apenas sigue a la inflación.')));
    }
    let pend = false;
    new MutationObserver(() => { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; ejemplo(); }); })
      .observe(real, { subtree: true, childList: true, characterData: true });
    ejemplo();
  });

  `;

const CSS_NUEVO = `
/* ajuste-guia-v6: orden real de la cuadrícula (Guía y Earnings a todo el ancho) + guía con pasos */
.tec-grid { grid-template-areas: "chart rebal" "real real" "guia guia" "earn earn"; }
#fxCard { grid-area: guia; }
#tecRealCard { grid-area: real; }
#tecEarnCard { grid-area: earn; }
@media (max-width: 1024px) { .tec-grid { grid-template-areas: "chart" "rebal" "real" "guia" "earn"; } }
#tecEarnCard .earn-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px; }
#fxCard > .fx-legend { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.fx-steps { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 6px 0 4px; }
.fx-step { display: flex; gap: 10px; align-items: flex-start; border: 1px solid #1f2733; border-radius: 10px; padding: 10px 12px; background: rgba(255,255,255,.02); }
.fx-step-n { flex: 0 0 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: rgba(0,217,163,.15); color: #00d9a3; font: 700 12px 'JetBrains Mono', monospace; }
.fx-step b { display: block; font-size: 13px; color: #e7ecf2; }
.fx-step span:not(.fx-step-n) { font-size: 12.5px; color: #8a94a3; line-height: 1.5; }
@media (max-width: 900px) { #fxCard > .fx-legend, .fx-steps { grid-template-columns: 1fr; } }
`;

const ok = [], fallo = [];
function archivo(rel) {
  const f = path.join(__dirname, rel);
  if (!fs.existsSync(f)) { fallo.push(rel + ': no existe'); return null; }
  return { f, rel, txt: fs.readFileSync(f, 'utf8') };
}
function guardar(a, nuevo, nota) {
  if (!fs.existsSync(a.f + '.bak5')) fs.writeFileSync(a.f + '.bak5', a.txt);
  fs.writeFileSync(a.f, nuevo);
  ok.push(a.rel + ': ' + nota);
}

const js = archivo('public/mejoras-v2.js');
if (js) {
  if (js.txt.includes('Guía con pasos')) ok.push('public/mejoras-v2.js: la guía con pasos ya estaba aplicada');
  else {
    const a = js.txt.indexOf('/* ========== 3)');
    const b = js.txt.indexOf('/* ========== 4)');
    if (a < 0 || b < 0 || b < a) fallo.push('public/mejoras-v2.js: no encontré los marcadores del bloque 3');
    else guardar(js, js.txt.slice(0, a) + NUEVO_BLOQUE + js.txt.slice(b), 'guía con pasos');
  }
}
const css = archivo('public/mejoras-v2.css');
if (css) {
  if (css.txt.includes('ajuste-guia-v6')) ok.push('public/mejoras-v2.css: ya estaba actualizado');
  else guardar(css, css.txt + CSS_NUEVO, 'Earnings debajo de la Guía y estilos de los pasos');
}

console.log('\n=== Aplicado ===');  ok.forEach((x) => console.log('  ✔ ' + x));
console.log('\n=== Revisar ===');   (fallo.length ? fallo : ['nada']).forEach((x) => console.log('  ! ' + x));
console.log('\nRecarga la página con Ctrl + Shift + R (no hace falta reiniciar el servidor).');
