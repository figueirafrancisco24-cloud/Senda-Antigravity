# corregir_graficos_fisher.py (v2) - Lumen Capital
# Tecnico: series limpias por periodo; acciones y portafolio en USD;
# solo Fisher (inflacion, rendimiento real) en bolivares.
from pathlib import Path
from datetime import datetime
import shutil, subprocess, tempfile, sys

SRV = Path("historico-api.js")
CLI = Path("public/rangos.js")
TEC = Path("public/tecnico-datos.js")
V1, V2 = "LUMEN_FISHER_PERIODO_V1", "LUMEN_FISHER_PERIODO_V2"
RESP = Path("datos-locales/sp500/respaldos")

for f in (SRV, CLI, TEC):
    if not f.exists():
        sys.exit(f"No encuentro {f}. Ejecuta el script en la carpeta del proyecto.")

actual = {f: f.read_text(encoding="utf-8") for f in (SRV, CLI, TEC)}
if any(V2 in t for t in actual.values()):
    sys.exit("La version 2 ya esta aplicada. No se modifico nada.")

# Si la version 1 ya se aplico, se parte de su respaldo (archivos originales)
srv, cli, tec = actual[SRV], actual[CLI], actual[TEC]
if V1 in srv or V1 in cli:
    previos = sorted(RESP.glob("graficos-fisher-*"))
    base = None
    for d in reversed(previos):
        a, b = d / SRV.name, d / CLI.name
        if a.exists() and b.exists():
            ta, tb = a.read_text(encoding="utf-8"), b.read_text(encoding="utf-8")
            if V1 not in ta and V1 not in tb:
                base = (d, ta, tb); break
    if not base:
        sys.exit("La version 1 esta aplicada y no encuentro su respaldo. No se modifico nada.")
    print("Version 1 detectada: se parte de su respaldo", base[0])
    srv, cli = base[1], base[2]

def cambiar(texto, anterior, nuevo, nombre):
    n = texto.count(anterior)
    if n != 1:
        sys.exit(f"No coincide: {nombre} ({n} coincidencias). No se modifico nada.")
    return texto.replace(anterior, nuevo, 1)

def bloque(texto, inicio, fin, nuevo, nombre):
    a = texto.find(inicio)
    b = texto.find(fin, a + 1) if a >= 0 else -1
    if a < 0 or b < 0 or texto.count(inicio) != 1:
        sys.exit(f"No coincide: {nombre}. No se modifico nada.")
    return texto[:a] + nuevo + texto[b + len(fin):]

# ---------------- SERVIDOR: historico-api.js ----------------
srv = cambiar(
    srv,
    "      const b = precios[s][base] * bcv(fechas[base]);\n"
    "      for (let k = base; k < n; k++) data[k] = r2(((precios[s][k] * bcv(fechas[k])) / b - 1) * 100);",
    "      const b = precios[s][base];\n"
    "      for (let k = base; k < n; k++) data[k] = r2((precios[s][k] / b - 1) * 100);",
    "rendimiento por accion en USD"
)
srv = cambiar(
    srv,
    "  const valor = (h, k) => Object.keys(h).reduce((a, s) => (precios[s] ? a + h[s] * precios[s][k] * bcv(fechas[k]) : a), 0);",
    "  const valor = (h, k, bs) => Object.keys(h).reduce((a, s) => (precios[s] ? a + h[s] * precios[s][k] * (bs ? bcv(fechas[k]) : 1) : a), 0);",
    "valor del portafolio"
)

srv_nuevo = r"""  // LUMEN_FISHER_PERIODO_V2
  // Acciones y portafolio en USD. Solo Fisher (inflacion y rendimiento real) en Bs.
  const serieValor = (bs) => {
    const val = new Array(n).fill(null), ap = new Array(n).fill(0);
    if (k0 >= 0) {
      let hPrev = tenencias(fechas[k0]);
      val[k0] = valor(hPrev, k0, bs);
      for (let k = k0 + 1; k < n; k++) {
        const h = tenencias(fechas[k]);
        val[k] = valor(h, k, bs);
        ap[k] = val[k] - valor(hPrev, k, bs);   // compras nuevas (aportes)
        hPrev = h;
      }
    }
    return { val, ap };
  };
  const U = serieValor(false), B = serieValor(true);
  const gananciaEntre = (S, a, b) => {
    if (a < 0 || b < a || S.val[a] == null || S.val[b] == null) return null;
    let ap = 0;
    for (let k = a + 1; k <= b; k++) ap += S.ap[k];
    return S.val[b] - S.val[a] - ap;
  };
  const rendCadena = (S, a, b) => {
    if (a < 0 || b < a || S.val[a] == null) return null;
    let cum = 1;
    for (let k = a + 1; k <= b; k++) { const p = S.val[k - 1]; if (p > 0) cum *= (S.val[k] - S.ap[k]) / p; }
    return (cum - 1) * 100;
  };
  const ganancia = U.val.map((v, k) => (k0 >= 0 && k >= k0 ? r2(gananciaEntre(U, k0, k)) : null));

  // Ganancia o perdida en USD de cada posicion
  out.forEach((o) => {
    const s = o.ticker;
    const b = indiceDesde(primera[s]);
    o.ganancia = new Array(n).fill(null);
    if (b < 0) return;
    const cant = (f) => lotes.reduce((a, l) => (l.simbolo === s && l.fecha <= f ? a + Number(l.cantidad) : a), 0);
    const v = (q, k) => q * precios[s][k];
    let qPrev = cant(fechas[b]);
    let ap = 0;
    const v0 = v(qPrev, b);
    o.ganancia[b] = 0;
    for (let k = b + 1; k < n; k++) {
      const q = cant(fechas[k]);
      ap += v(q - qPrev, k);
      qPrev = q;
      o.ganancia[k] = r2(v(q, k) - v0 - ap);
    }
  });

  // Fisher: se dibuja en los dias del periodo con INPC publicado (no se inventa inflacion)
  const pts = indiceInpc();
  const kb = k0 >= 0 ? k0 : indiceDesde(primeraGlobal);
  const fisher = new Array(n).fill(null);
  let kF0 = -1, kF1 = -1;
  if (kb >= 0) {
    for (let k = kb; k < n; k++) {
      if (indiceEn(pts, T[k]) != null) { if (kF0 < 0) kF0 = k; kF1 = k; }
    }
  }
  if (kF0 >= 0) {
    const i0 = indiceEn(pts, T[kF0]);
    for (let k = kF0; k <= kF1; k++) {
      const ik = indiceEn(pts, T[k]);
      if (ik != null) fisher[k] = r2((ik / i0 - 1) * 100);
    }
  }

  // Periodo completo en USD
  const periodo = k0 >= 0 ? {
    desde: fechas[k0], hasta: fechas[n - 1], rendimiento: r2(rendCadena(U, k0, n - 1)),
    ganancia: r2(gananciaEntre(U, k0, n - 1)), valorInicial: r2(U.val[k0]), valorFinal: r2(U.val[n - 1])
  } : null;

  // Fisher en Bs: rendimiento del portafolio en Bs frente al INPC, misma ventana de fechas
  let comparacion = null;
  if (kF0 >= 0 && kF1 > kF0 && B.val[kF0] != null) {
    const R = rendCadena(B, kF0, kF1);
    const iA = indiceEn(pts, T[kF0]), iB = indiceEn(pts, T[kF1]);
    const F = (iB / iA - 1) * 100;
    let requerido = B.val[kF0] * (iB / iA - 1);
    for (let k = kF0 + 1; k <= kF1; k++) {
      if (B.ap[k]) requerido += B.ap[k] * (iB / indiceEn(pts, T[k]) - 1);
    }
    const gan = gananciaEntre(B, kF0, kF1);
    comparacion = {
      desde: fechas[kF0], hasta: fechas[kF1],
      rendimientoBs: r2(R), gananciaBs: r2(gan),
      fisher: r2(F),
      real: r2(((1 + R / 100) / (1 + F / 100) - 1) * 100),
      inflacionSupera: F > R,
      inflacionBs: r2(requerido),
      realBs: gan == null ? null : r2(gan - requerido)
    };
  }
  const mesesInpc = Object.keys(INPC_MENSUAL).sort();

  return {
    ts: T.map((x) => x * 1000), series: out, portafolio: port, fisher,
    fisherDisponible: kF0 >= 0 && kF1 > kF0, hoy, desde: fechas[0],
    ganancia, valor: U.val.map(r2), bcv: fechas.map((f) => r2(bcv(f))),
    periodo, comparacion,
    inpc: { desde: mesesInpc[0] || null, hasta: mesesInpc[mesesInpc.length - 1] || null }
  };
}
"""

srv = bloque(
    srv,
    "  const pts = indiceInpc();\n  const kb = k0 >= 0 ? k0 : indiceDesde(primeraGlobal);",
    "fisherDisponible: fisher.some((v) => v != null), hoy, desde: fechas[0] };\n}\n",
    srv_nuevo,
    "calculo de Fisher en historico-api.js"
)

# ---------------- NAVEGADOR: public/rangos.js ----------------
cli_aplicar = r"""  // LUMEN_FISHER_PERIODO_V2
  const PALETA = ['#00d9a3', '#5aa9ff', '#b18cff', '#ff6fae', '#ffd166', '#4dd0e1'];
  const FISHER_COL = '#ff8a3d';
  const okN = (v) => v != null && Number.isFinite(Number(v));
  const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
  const pctTxt = (v) => (okN(v) ? sgn(v) + num(Math.abs(v), 2) + ' %' : '—');
  const usdTxt = (v) => (okN(v) ? sgn(v) + '$' + num(Math.abs(v), 2) : '—');
  const bsTxt = (v) => (okN(v) ? sgn(v) + 'Bs ' + num(Math.abs(v), 2) : '—');
  const fIso = (f) => (f ? f.slice(8, 10) + '/' + f.slice(5, 7) + '/' + f.slice(0, 4) : '');
  const mIso = (ym) => (ym ? ym.slice(5, 7) + '/' + ym.slice(0, 4) : '');

  // Reconstruye los datasets desde cero: no quedan restos de la serie anterior
  function aplicarDatos(chart, d, cfg) {
    const n = d.ts.length;
    const pts = (arr) => (arr || []).map((v, i) => ({ x: i, y: okN(v) ? Number(v) : null }));
    const previos = new Map(chart.data.datasets.map((ds) => [ds.label, ds]));
    const comunes = { pointRadius: n > 60 ? 0 : 2, pointHoverRadius: 4, pointHitRadius: 8, spanGaps: false, tension: 0.15 };
    const crear = (label, data, i, extra) => {
      const p = previos.get(label) || {};
      const color = p.borderColor || (label === 'Fisher' ? FISHER_COL : PALETA[i % PALETA.length]);
      return Object.assign({
        label, data: pts(data), borderColor: color,
        backgroundColor: p.backgroundColor || color, pointBackgroundColor: color,
        borderWidth: p.borderWidth || 2, fill: !!p.fill, order: p.order
      }, comunes, extra || {});
    };
    const datasets = cfg.tipo === 'acciones'
      ? d.series.map((s, i) => crear(s.ticker, s.data, i, { _usd: s.ganancia || null }))
      : [crear('Portafolio', d.portafolio, 0, { _usd: d.ganancia || null })];
    datasets.push(crear('Fisher', d.fisher, 0, { borderDash: [6, 4], fill: false, order: 0, borderWidth: 2.5 }));
    chart.data = { labels: [], datasets };

    const o = chart.options;
    o.scales.x = {
      type: 'linear', min: 0, max: Math.max(1, n - 1),
      ticks: { display: false }, grid: { color: 'rgba(255,255,255,0.03)', drawTicks: false }, border: { color: '#1f2733' }
    };
    o.scales.y = {
      grace: '5%',
      ticks: { maxTicksLimit: 8, color: COL.faint, callback: (v) => Math.round(v) + '%', font: { family: MONO, size: 11 } },
      grid: { color: 'rgba(255,255,255,0.04)' }, border: { color: '#1f2733' }
    };
    const tt = (o.plugins && o.plugins.tooltip) || {};
    o.plugins.tooltip = Object.assign({}, tt, {
      filter: (it) => it.parsed && it.parsed.y != null,
      callbacks: Object.assign({}, tt.callbacks, {
        title: (items) => (items.length ? fmtFecha(d.ts[Math.round(items[0].parsed.x)], cfg.rango) : ''),
        label: (c) => {
          const y = c.parsed.y;
          if (c.dataset.label === 'Fisher') return ' Fisher (inflación en Bs): ' + pctTxt(y);
          const m = c.dataset._usd ? c.dataset._usd[c.dataIndex] : null;
          return ' ' + c.dataset.label + ': ' + pctTxt(y) + (okN(m) ? ' · ' + usdTxt(m) : '');
        }
      })
    });
    chart.update('none');
  }

  // Resumen breve bajo la grafica y tarjetas de Rendimiento real vs. Fisher
  function resumirPeriodo(card, wrap, d, cfg) {
    let nota = wrap.querySelector('.rg-nota');
    if (!nota) { nota = el('div', 'rg-msg rg-nota'); wrap.appendChild(nota); }
    const c = d.comparacion, p = d.periodo;
    const lineas = [];
    if (p) lineas.push('Periodo ' + cfg.rango + ' (' + fIso(p.desde) + ' – ' + fIso(p.hasta) + '): portafolio ' + pctTxt(p.rendimiento) + ' · ' + usdTxt(p.ganancia) + '.');
    if (c) {
      lineas.push('Fisher en Bs (' + fIso(c.desde) + ' – ' + fIso(c.hasta) + '): '
        + (c.inflacionSupera
          ? 'la inflación (' + pctTxt(c.fisher) + ') supera al portafolio en Bs (' + pctTxt(c.rendimientoBs) + ').'
          : 'el portafolio en Bs (' + pctTxt(c.rendimientoBs) + ') supera a la inflación (' + pctTxt(c.fisher) + ').')
        + ' Rendimiento real: ' + pctTxt(c.real) + ' · ' + bsTxt(c.realBs) + '.');
    } else {
      lineas.push('Fisher no se dibuja en este periodo: el BCV ha publicado el INPC hasta ' + mIso(d.inpc && d.inpc.hasta) + '.');
    }
    nota.replaceChildren(...lineas.map((t) => el('div', null, t)));
    nota.hidden = false;

    if (!card) return;
    const sub = card.querySelector('.card-head .muted');
    if (cfg.tipo === 'acciones') {
      if (sub) sub.textContent = 'Rendimiento en USD acumulado (%) · Fisher (inflación INPC en Bs) en naranja';
      return;
    }
    if (sub) sub.textContent = 'Rendimiento del portafolio en USD · Fisher y rendimiento real en Bs';
    const cls = (v) => (v == null ? '' : v >= 0 ? 'pos' : 'neg');
    const set = (k, rot, v, linea, clase) => {
      const nodo = card.querySelector('[data-k="' + k + '"]');
      if (!nodo) return;
      nodo.textContent = pctTxt(v);
      nodo.className = 'real-tile-val' + (clase ? ' ' + clase : '');
      const lab = nodo.parentElement.querySelector('.real-tile-label');
      if (lab) lab.textContent = rot;
      let s = nodo.parentElement.querySelector('.real-tile-bs');
      if (!s) {
        s = el('div', 'real-tile-bs');
        s.style.cssText = 'margin-top:6px;font-size:12px;color:var(--text-muted,#8a94a3);font-variant-numeric:tabular-nums';
        nodo.after(s);
      }
      s.textContent = linea || '';
    };
    set('nominal', 'Rendimiento (' + cfg.rango + ', USD)', p ? p.rendimiento : null, p ? usdTxt(p.ganancia) : '', cls(p && p.rendimiento));
    if (c) {
      set('real', 'Rendimiento real (Bs)', c.real,
        c.realBs == null ? '' : bsTxt(c.realBs) + (c.inflacionSupera ? ' frente a la inflación' : ' sobre la inflación'), cls(c.real));
      set('fisher', 'Fisher (inflación, Bs)', c.fisher, bsTxt(c.inflacionBs) + ' para igualarla', '');
    } else {
      set('real', 'Rendimiento real (Bs)', null, 'Sin INPC publicado en el periodo', '');
      set('fisher', 'Fisher (inflación, Bs)', null, 'INPC hasta ' + mIso(d.inpc && d.inpc.hasta), '');
    }
  }

"""

cli = bloque(
    cli,
    "  function aplicarDatos(chart, d, cfg) {",
    "    chart.update('none');\n  }\n\n",
    cli_aplicar,
    "aplicarDatos en rangos.js"
)
cli = cambiar(
    cli,
    "      if (!d.fisherDisponible) { msg.textContent = 'Fisher no se muestra en este periodo: el BCV aún no publica la inflación de estos meses.'; msg.hidden = false; }",
    "      resumirPeriodo(card, wrap, d, cfg);",
    "mensaje de Fisher en cargarTec"
)
cli = cambiar(
    cli,
    "    const seq = ++cfg.seq;\n    wrap.classList.add('is-loading'); msg.hidden = true;",
    "    const seq = ++cfg.seq;\n    wrap.classList.add('is-loading'); msg.hidden = true;\n"
    "    const notaPrev = wrap.querySelector('.rg-nota'); if (notaPrev) notaPrev.hidden = true;",
    "inicio de carga en cargarTec"
)

# ---------------- Subtitulo inicial: public/tecnico-datos.js ----------------
tec_cambio = False
for viejo in ("'Rendimiento en Bs acumulado (%) · Fisher (inflación INPC) en naranja'",
              "'Rendimiento en Bs acumulado (%) · Fisher aparecerá cuando el BCV publique la inflación del mes de tu compra'"):
    if tec.count(viejo) == 1:
        tec = tec.replace(viejo, viejo.replace("Rendimiento en Bs acumulado", "Rendimiento en USD acumulado"), 1)
        tec_cambio = True

# ---------------- Comprobacion de sintaxis antes de escribir ----------------
with tempfile.TemporaryDirectory() as tmp:
    for nombre, contenido in (("historico-api.js", srv), ("rangos.js", cli), ("tecnico-datos.js", tec)):
        f = Path(tmp) / nombre
        f.write_text(contenido, encoding="utf-8")
        r = subprocess.run(["node", "--check", str(f)], capture_output=True, text=True)
        if r.returncode:
            sys.exit("Error de sintaxis en " + nombre + ". No se modifico nada.\n" + r.stderr)

respaldo = RESP / ("graficos-fisher-v2-" + datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
respaldo.mkdir(parents=True, exist_ok=False)
for f in (SRV, CLI, TEC):
    shutil.copy2(f, respaldo / f.name)
SRV.write_text(srv, encoding="utf-8")
CLI.write_text(cli, encoding="utf-8")
if tec_cambio:
    TEC.write_text(tec, encoding="utf-8")

print("Tecnico corregido: series limpias por periodo.")
print("Acciones y portafolio en USD (% y $). Fisher y rendimiento real en Bs.")
print("Sintaxis comprobada. No se modificaron datos.")
print("Respaldo:", respaldo)
