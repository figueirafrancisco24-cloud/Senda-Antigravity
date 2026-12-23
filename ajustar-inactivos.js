// ajustar-inactivos.js — mueve la lista "Portafolios inactivos" a Portafolio > Información (al lado de "Inactivar portafolio")
// Uso (en la carpeta del proyecto):  node ajustar-inactivos.js
const fs = require('fs');
const path = require('path');

const NUEVO_BLOQUE = String.raw`/* ========== 1) Lista "Portafolios inactivos" (dentro de Portafolio > Información) ========== */
  (() => {
    const st = { lista: [], actual: null };
    let selects = [];
    const etiqueta = (p) => (window.TEG_SEL && window.TEG_SEL.etiqueta
      ? window.TEG_SEL.etiqueta(p)
      : ((p && p.nombre && String(p.nombre).trim()) ? p.nombre : 'Portafolio ' + (p ? p.numero : '')));

    function nuevoSelector(ref) {
      const sel = el('select', 'vp-btn inx-select');
      sel.setAttribute('aria-label', 'Portafolios inactivos');
      if (ref) {
        const cs = window.getComputedStyle(ref);
        sel.style.fontFamily = cs.fontFamily; sel.style.fontSize = cs.fontSize; sel.style.fontWeight = cs.fontWeight;
        sel.style.letterSpacing = cs.letterSpacing; sel.style.lineHeight = cs.lineHeight;
        sel.style.height = cs.height; sel.style.borderRadius = cs.borderRadius;
        sel.style.paddingTop = cs.paddingTop; sel.style.paddingBottom = cs.paddingBottom; sel.style.paddingLeft = cs.paddingLeft;
      }
      sel.addEventListener('change', () => { const id = Number(sel.value); sel.value = ''; if (id) abrir(id); });
      selects = selects.filter((s) => s.isConnected);
      selects.push(sel);
      return sel;
    }
    function pintar() {
      selects = selects.filter((s) => s.isConnected);
      selects.forEach((sel) => {
        sel.innerHTML = '';
        const n = st.lista.length;
        const o0 = el('option', null, 'Portafolios inactivos (' + n + ')'); o0.value = '';
        sel.appendChild(o0);
        st.lista.forEach((p) => { const o = el('option', null, etiqueta(p) + ' · ' + fechaLocal(p.creado_en)); o.value = String(p.id); sel.appendChild(o); });
        sel.disabled = n === 0; sel.value = '';
      });
    }
    function montar() {
      const vInfo = document.getElementById('ptInformacion');
      if (!vInfo) return;
      const izq = vInfo.querySelector('.vp-actions-l');
      if (izq && !izq.querySelector('.inx-select')) {
        izq.appendChild(nuevoSelector(izq.querySelector('button')));
        pintar();
      }
      const vacio = vInfo.querySelector('.vp-cargando .vp-btn');
      if (vacio && !vacio.parentNode.querySelector('.inx-select')) {
        vacio.insertAdjacentElement('afterend', nuevoSelector(vacio));
        pintar();
      }
    }
    async function refrescar() {
      try { const d = await api('/api/portafolios-lista'); st.lista = d.inactivos || []; pintar(); } catch (_) { /* conserva la lista */ }
    }

    const modal = el('div', 'inx-modal'); modal.hidden = true;
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = '<div class="inx-card">' +
      '<span class="inx-badge">Inactivo</span>' +
      '<h2 class="inx-title" id="inxT"></h2>' +
      '<div class="inx-sub" id="inxSub"></div>' +
      '<div class="inx-body" id="inxBody"></div>' +
      '<div class="inx-error" id="inxErr" hidden></div>' +
      '<div class="inx-actions">' +
      '<button type="button" class="inx-btn inx-ghost" id="inxCerrar">Cerrar</button>' +
      '<button type="button" class="inx-btn inx-primary" id="inxActivar">Activar portafolio</button>' +
      '</div></div>';
    document.body.appendChild(modal);
    const $ = (id) => modal.querySelector('#' + id);
    const cerrar = () => { modal.hidden = true; st.actual = null; };
    $('inxCerrar').addEventListener('click', cerrar);
    modal.addEventListener('click', (e) => { if (e.target === modal) cerrar(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) cerrar(); });

    function tile(l, v, extra) {
      const t = el('div', 'inx-tile' + (extra ? ' ' + extra : ''));
      t.appendChild(el('div', 'inx-l', l)); t.appendChild(el('div', 'inx-v', v));
      return t;
    }
    function detalle(d) {
      const body = $('inxBody'); body.innerHTML = '';
      const p = d.portafolio, lotes = d.lotes || [];
      const g = el('div', 'inx-tiles');
      g.appendChild(tile('Motivo', p.motivo, 'wide'));
      g.appendChild(tile('Periodo de tiempo', PERIODOS[p.periodo] || p.periodo));
      g.appendChild(tile('Riesgo a tolerar por acción', p.riesgo + '%'));
      g.appendChild(tile('Modo', p.modo === 'A1' ? 'A1 · Modo IA' : p.modo === 'B1' ? 'B1 · Añadir activos' : '—'));
      body.appendChild(g);
      const r = el('div', 'inx-tiles');
      r.appendChild(tile('Activos', String(d.activos.length)));
      r.appendChild(tile('Lotes de compra', String(lotes.length)));
      r.appendChild(tile('Total invertido', usd(lotes.reduce((a, l) => a + Number(l.monto), 0))));
      body.appendChild(r);
      d.activos.forEach((a) => {
        const ls = lotes.filter((l) => l.simbolo === a.simbolo);
        const inv = ls.reduce((s, l) => s + Number(l.monto), 0), cant = ls.reduce((s, l) => s + Number(l.cantidad), 0);
        const row = el('div', 'inx-act');
        const izq = el('div'); izq.appendChild(el('span', 'inx-tk', a.simbolo)); izq.appendChild(document.createTextNode(a.nombre || a.simbolo));
        row.appendChild(izq);
        row.appendChild(el('div', 'inx-sub', ls.length ? ls.length + (ls.length === 1 ? ' lote · ' : ' lotes · ') + usd(inv) + ' · ' + acc(cant) + ' acciones' : 'Sin compras registradas'));
        body.appendChild(row);
      });
    }
    async function abrir(id) {
      const p = st.lista.find((x) => x.id === id); if (!p) return;
      st.actual = p;
      $('inxT').textContent = etiqueta(p);
      $('inxSub').textContent = 'Creado el ' + fechaLocal(p.creado_en) + ' · Solo lectura: activa el portafolio para volver a usarlo';
      $('inxBody').innerHTML = ''; $('inxBody').appendChild(el('div', 'inx-load', 'Cargando portafolio…'));
      $('inxErr').hidden = true;
      const b = $('inxActivar'); b.disabled = false; b.textContent = 'Activar portafolio';
      modal.hidden = false; b.focus();
      try { const d = await api('/api/portafolios/' + id); if (st.actual === p) detalle(d); }
      catch (e) { $('inxBody').innerHTML = ''; $('inxBody').appendChild(el('div', 'inx-load', e.message)); }
    }
    $('inxActivar').addEventListener('click', async () => {
      const p = st.actual; if (!p) return;
      const b = $('inxActivar'); b.disabled = true; b.textContent = 'Activando…'; $('inxErr').hidden = true;
      try {
        await api('/api/portafolios/' + p.id + '/activar', 'PUT');
        cerrar();
        const S = window.TEG_SEL;
        if (S) { await S.refrescar(); S.fijar(p.id, 'programatico'); }
        await refrescar();
        if (window.TEG_INFO) window.TEG_INFO.irAInformacion();
      } catch (e) { $('inxErr').textContent = e.message; $('inxErr').hidden = false; b.disabled = false; b.textContent = 'Activar portafolio'; }
    });

    window.TEG_INACTIVOS = { refrescar };
    document.addEventListener('teg:lista', refrescar);
    esperar(() => document.getElementById('ptInformacion'), () => {
      new MutationObserver(montar).observe(document.getElementById('ptInformacion'), { childList: true });
      montar();
    });
    refrescar();
  })();

  `;

const CSS_NUEVO = `
/* ajuste-inactivos-v3: lista de inactivos dentro de Información, en naranja suave */
.inx-selwrap { display: none !important; }
select.inx-select {
  appearance: none; -webkit-appearance: none; cursor: pointer; max-width: 300px; margin: 0; margin-left: 0;
  padding-right: 38px; font-family: inherit;
  background: rgba(255, 138, 61, .10) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23ffb98a' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E") no-repeat right 14px center;
  color: #ffb98a; border: 1px solid rgba(255, 138, 61, .5);
}
select.inx-select:hover:not(:disabled) { background-color: rgba(255, 138, 61, .16); }
select.inx-select:disabled { opacity: .65; cursor: default; }
select.inx-select option { background: #0d1117; color: #e7ecf2; }
.vp-cargando select.inx-select { margin-left: 10px; }
.inx-badge { color: #ffb98a; border-color: rgba(255, 138, 61, .5); }
`;

const ok = [], fallo = [];
function archivo(rel) {
  const f = path.join(__dirname, rel);
  if (!fs.existsSync(f)) { fallo.push(rel + ': no existe'); return null; }
  return { f, rel, txt: fs.readFileSync(f, 'utf8') };
}
function guardar(a, nuevo, nota) {
  if (!fs.existsSync(a.f + '.bak2')) fs.writeFileSync(a.f + '.bak2', a.txt);
  fs.writeFileSync(a.f, nuevo);
  ok.push(a.rel + ': ' + nota);
}

const js = archivo('public/mejoras-v2.js');
if (js) {
  if (js.txt.includes('dentro de Portafolio > Información')) ok.push('public/mejoras-v2.js: ya estaba actualizado');
  else {
    const a = js.txt.indexOf('/* ========== 1)');
    const b = js.txt.indexOf('/* ========== 2)');
    if (a < 0 || b < 0 || b < a) fallo.push('public/mejoras-v2.js: no encontré los marcadores del bloque 1 (¿es la versión más reciente del archivo?)');
    else guardar(js, js.txt.slice(0, a) + NUEVO_BLOQUE + js.txt.slice(b), 'lista de inactivos movida a Información');
  }
}
const css = archivo('public/mejoras-v2.css');
if (css) {
  if (css.txt.includes('ajuste-inactivos-v3')) ok.push('public/mejoras-v2.css: ya estaba actualizado');
  else guardar(css, css.txt + CSS_NUEVO, 'estilo naranja suave');
}

console.log('\n=== Aplicado ===');  ok.forEach((x) => console.log('  ✔ ' + x));
console.log('\n=== Revisar ===');   (fallo.length ? fallo : ['nada']).forEach((x) => console.log('  ! ' + x));
console.log('\nRecarga la página con Ctrl + Shift + R (no hace falta reiniciar el servidor).');
