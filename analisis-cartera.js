// analisis-cartera.js - Analisis de cartera (concentracion, diversificacion, riesgo, salud, desempeno).
// Modulo puro: sin red ni base de datos. Todo calculo es determinista; la IA solo podra redactar despues.
'use strict';

const VERSION = 'cartera-1.0';
// Umbrales PROPUESTOS (editables). Se ligan a la tolerancia por accion elegida en el perfil (15, 20 o 25).
const CONFIG = {
  maxPosicionPorRiesgo: { 15: 0.25, 20: 0.30, 25: 0.35 },
  maxIndustria: 0.40,
  minPosiciones: 5,
  minNEfectivo: 4,
  derivaPuntos: 0.05,
  corrAlta: 0.70, corrMedia: 0.50,
  minObservaciones: 120, ventana: 252,
  vigilanciaMixta: 0.30, vigilanciaDesfavorable: 0.50, criticaDesfavorable: 0.15
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const r2 = (v) => (num(v) == null ? null : Math.round(v * 100) / 100);
const media = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const desv = (a) => { const m = media(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
function correlacion(a, b) {
  const ma = media(a), mb = media(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

// Alinea series por fecha comun y devuelve retornos simples diarios de la ultima ventana
function retornosAlineados(series, simbolos, ventana) {
  let comunes = null;
  for (const s of simbolos) {
    const f = new Set((series[s] && series[s].fechas) || []);
    comunes = comunes == null ? f : new Set([...comunes].filter((d) => f.has(d)));
  }
  const fechas = comunes ? [...comunes].sort().slice(-(ventana + 1)) : [];
  const ret = {};
  for (const s of simbolos) {
    const mapa = new Map(series[s].fechas.map((d, i) => [d, series[s].cierres[i]]));
    ret[s] = [];
    for (let i = 1; i < fechas.length; i++) {
      const a = mapa.get(fechas[i - 1]), b = mapa.get(fechas[i]);
      ret[s].push(a > 0 && b > 0 ? b / a - 1 : null);
    }
  }
  const n = fechas.length ? fechas.length - 1 : 0;
  const ok = [];
  for (let i = 0; i < n; i++) if (simbolos.every((s) => ret[s][i] != null)) ok.push(i);
  const limpio = {};
  for (const s of simbolos) limpio[s] = ok.map((i) => ret[s][i]);
  return { ret: limpio, n: ok.length, desde: fechas[0] || null, hasta: fechas[fechas.length - 1] || null };
}

function f(estado, motivo, datos) { return { estado, motivo, datos: datos || {} }; }

function analizarCartera({ perfil, posiciones, series, benchmark, comparacion, salud }) {
  const riesgo = Number(perfil && perfil.riesgo);
  const L = CONFIG.maxPosicionPorRiesgo[riesgo];
  const limitaciones = [];
  if (!L) return { version: VERSION, veredicto: { estado: 'no_evaluable', titulo: 'No evaluable', texto: 'El perfil no tiene una tolerancia valida (15, 20 o 25).' }, filtros: {}, recomendaciones: [], limitaciones: ['Perfil incompleto.'] };

  const pos = (posiciones || []).filter((p) => num(p.valor) > 0 && num(p.invertido) > 0);
  if (!pos.length) return { version: VERSION, veredicto: { estado: 'no_evaluable', titulo: 'No evaluable', texto: 'No hay posiciones con valor y costo validos.' }, filtros: {}, recomendaciones: [], limitaciones: ['Sin posiciones.'] };

  const total = pos.reduce((s, p) => s + p.valor, 0), costo = pos.reduce((s, p) => s + p.invertido, 0);
  const filas = pos.map((p) => ({
    simbolo: p.simbolo, industria: p.industria || null, peso: p.valor / total, pesoCosto: p.invertido / costo,
    rendimiento: p.invertido > 0 ? (p.valor / p.invertido - 1) * 100 : null
  })).sort((a, b) => b.peso - a.peso);
  const N = filas.length;
  const hhi = filas.reduce((s, x) => s + x.peso ** 2, 0), nEf = 1 / hhi;
  const top1 = filas[0].peso, top3 = filas.slice(0, 3).reduce((s, x) => s + x.peso, 0);

  // 1) CONCENTRACION
  let conc;
  if (N < 3) conc = f('desfavorable', 'Solo ' + N + (N === 1 ? ' posicion' : ' posiciones') + ': el resultado depende de muy pocas empresas.', {});
  else if (top1 > L * 1.25) conc = f('desfavorable', filas[0].simbolo + ' pesa ' + r2(top1 * 100) + ' %, muy por encima del limite de referencia de ' + r2(L * 100) + ' % para tu tolerancia.');
  else if (top1 > L || nEf < CONFIG.minNEfectivo) conc = f('mixta', top1 > L ? filas[0].simbolo + ' pesa ' + r2(top1 * 100) + ' %, sobre el limite de referencia de ' + r2(L * 100) + ' %.' : 'Equivale a ' + r2(nEf) + ' posiciones de igual peso; menos de ' + CONFIG.minNEfectivo + '.');
  else conc = f('favorable', 'La mayor posicion pesa ' + r2(top1 * 100) + ' % y equivale a ' + r2(nEf) + ' posiciones de igual peso.');
  conc.datos = { posiciones: N, top1: r2(top1 * 100), top3: r2(top3 * 100), hhi: r2(hhi * 10000) / 10000, nEfectivo: r2(nEf), limite: r2(L * 100) };

  // 2) DIVERSIFICACION (industria + correlacion)
  const conInd = filas.filter((x) => x.industria);
  const porInd = {};
  conInd.forEach((x) => { porInd[x.industria] = (porInd[x.industria] || 0) + x.peso; });
  const indTop = Object.entries(porInd).sort((a, b) => b[1] - a[1])[0];
  const simbolos = filas.map((x) => x.simbolo);
  let corrMedia = null, nObs = 0, ventana = null;
  const sinSerie = simbolos.filter((s) => !(series && series[s] && series[s].fechas && series[s].fechas.length > 2));
  if (N >= 2 && !sinSerie.length) {
    const R = retornosAlineados(series, simbolos, CONFIG.ventana);
    nObs = R.n; ventana = { desde: R.desde, hasta: R.hasta };
    if (R.n >= CONFIG.minObservaciones) {
      const cs = [];
      for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { const c = correlacion(R.ret[simbolos[i]], R.ret[simbolos[j]]); if (c != null) cs.push(c); }
      if (cs.length) corrMedia = media(cs);
    }
  }
  const cobInd = conInd.reduce((s, x) => s + x.peso, 0);
  let div;
  if (N < 2) div = f('insuficiente', 'Con una sola posicion no hay diversificacion que medir.');
  else {
    const piezas = [];
    let peor = 'favorable';
    const sube = (e) => { if (e === 'desfavorable' || (e === 'mixta' && peor === 'favorable')) peor = e; };
    if (indTop && cobInd >= 0.6) {
      if (indTop[1] > CONFIG.maxIndustria * 1.25) { sube('desfavorable'); piezas.push('La industria "' + indTop[0] + '" suma ' + r2(indTop[1] * 100) + ' %.'); }
      else if (indTop[1] > CONFIG.maxIndustria) { sube('mixta'); piezas.push('La industria "' + indTop[0] + '" suma ' + r2(indTop[1] * 100) + ' %, sobre la referencia de ' + r2(CONFIG.maxIndustria * 100) + ' %.'); }
    } else piezas.push('Faltan datos de industria para ' + r2((1 - cobInd) * 100) + ' % de la cartera.');
    if (corrMedia != null) {
      if (corrMedia >= CONFIG.corrAlta) { sube('desfavorable'); piezas.push('La correlacion media entre posiciones es ' + r2(corrMedia) + ': se mueven casi juntas.'); }
      else if (corrMedia >= CONFIG.corrMedia) { sube('mixta'); piezas.push('La correlacion media entre posiciones es ' + r2(corrMedia) + ' (moderada).'); }
      else piezas.push('Correlacion media entre posiciones: ' + r2(corrMedia) + '.');
    } else piezas.push('No hay historial comun suficiente para medir correlaciones (' + nObs + ' observaciones; minimo ' + CONFIG.minObservaciones + ').');
    const medible = (indTop && cobInd >= 0.6) || corrMedia != null;
    div = f(medible ? peor : 'insuficiente', piezas.join(' '));
  }
  div.datos = { industrias: Object.fromEntries(Object.entries(porInd).map(([k, v]) => [k, r2(v * 100)])), coberturaIndustria: r2(cobInd * 100), correlacionMedia: r2(corrMedia), observaciones: nObs, ventana };

  // 3) RIESGO (volatilidad, caida maxima y beta con pesos actuales sobre el historial reciente)
  let riesgoF = f('insuficiente', 'No hay historial suficiente para estimar volatilidad y caida maxima.');
  if (!sinSerie.length) {
    const R = retornosAlineados(series, simbolos, CONFIG.ventana);
    if (R.n >= CONFIG.minObservaciones) {
      const rp = [];
      for (let i = 0; i < R.n; i++) rp.push(filas.reduce((s, x) => s + x.peso * R.ret[x.simbolo][i], 0));
      let acum = 1, pico = 1, mdd = 0;
      rp.forEach((r) => { acum *= 1 + r; pico = Math.max(pico, acum); mdd = Math.min(mdd, acum / pico - 1); });
      const vol = desv(rp) * Math.sqrt(252) * 100;
      let beta = null;
      if (benchmark && benchmark.fechas && benchmark.fechas.length > 2) {
        const B = retornosAlineados({ ...series, __B: benchmark }, [...simbolos, '__B'], CONFIG.ventana);
        if (B.n >= CONFIG.minObservaciones) {
          const rp2 = []; for (let i = 0; i < B.n; i++) rp2.push(filas.reduce((s, x) => s + x.peso * B.ret[x.simbolo][i], 0));
          const rb = B.ret.__B, mb = media(rb), mp = media(rp2);
          let cov = 0, vb = 0; for (let i = 0; i < B.n; i++) { cov += (rp2[i] - mp) * (rb[i] - mb); vb += (rb[i] - mb) ** 2; }
          beta = vb > 0 ? cov / vb : null;
        }
      }
      const caida = -mdd * 100;
      let estado = 'favorable';
      if (caida > riesgo) estado = 'desfavorable'; else if (caida > riesgo / 2) estado = 'mixta';
      riesgoF = f(estado, 'Con los pesos actuales, la caida maxima de los ultimos ' + R.n + ' dias habria sido ' + r2(caida) + ' % (referencia de tu tolerancia: ' + riesgo + ' %) y la volatilidad anual ' + r2(vol) + ' %' + (beta != null ? ', beta ' + r2(beta) : '') + '.');
      riesgoF.datos = { volatilidadAnual: r2(vol), caidaMaxima: r2(caida), beta: r2(beta), observaciones: R.n, ventana: { desde: R.desde, hasta: R.hasta }, metodo: 'pesos_actuales_sobre_historial_reciente' };
    }
  }
  if (riesgoF.estado === 'insuficiente') limitaciones.push('Riesgo cuantitativo no evaluable: historial comun insuficiente.');

  // 4) SALUD DE LAS EMPRESAS (posiciones en vigilancia / criticas, ponderadas por peso)
  const estados = new Map((posiciones || []).map((p) => [p.simbolo, p.estadoSeguimiento || null]));
  let pVig = 0, pCrit = 0, conSeg = 0;
  filas.forEach((x) => { const e = estados.get(x.simbolo); if (e) conSeg += x.peso; if (e === 'vigilancia') pVig += x.peso; if (e === 'critica') pCrit += x.peso; });
  const negativas = Object.entries(salud || {}).filter(([, v]) => v && ['evaluar_reduccion'].includes(v.accion)).map(([k]) => k);
  let sal;
  if (conSeg < 0.5) sal = f('insuficiente', 'No hay seguimiento de perdida disponible para la mayor parte de la cartera.');
  else if (pCrit >= CONFIG.criticaDesfavorable || pVig + pCrit >= CONFIG.vigilanciaDesfavorable) sal = f('desfavorable', r2((pVig + pCrit) * 100) + ' % de la cartera esta en vigilancia o con la tolerancia excedida (' + r2(pCrit * 100) + ' % critica).');
  else if (pVig + pCrit >= CONFIG.vigilanciaMixta || pCrit > 0 || negativas.length) sal = f('mixta', r2((pVig + pCrit) * 100) + ' % de la cartera requiere seguimiento' + (negativas.length ? '; estudio individual sugiere evaluar reduccion en ' + negativas.join(', ') + '.' : '.'));
  else sal = f('favorable', 'Ninguna posicion relevante esta en vigilancia.');
  sal.datos = { pesoVigilancia: r2(pVig * 100), pesoCritica: r2(pCrit * 100), estudiosConReduccion: negativas };

  // 5) DESEMPENO frente a inflacion (Fisher en USD)
  let des;
  const c = comparacion;
  if (!c || num(c.real) == null) des = f('insuficiente', 'Aun no hay un tramo con inflacion oficial publicada para comparar.');
  else if (c.real >= 0) des = f('favorable', 'El portafolio supero a la inflacion medida en dolares: rendimiento real ' + r2(c.real) + ' %.');
  else if (c.real >= -5) des = f('mixta', 'El portafolio quedo ligeramente por debajo de la inflacion en dolares: rendimiento real ' + r2(c.real) + ' %.');
  else des = f('desfavorable', 'El portafolio quedo claramente por debajo de la inflacion en dolares: rendimiento real ' + r2(c.real) + ' %.');
  des.datos = c ? { desde: c.desde, hasta: c.hasta, rendimiento: c.rendimiento, fisher: c.fisher, real: c.real } : {};

  // 6) ASIGNACION: deriva frente al peso con que se invirtio (no hay pesos objetivo guardados)
  const deriva = filas.map((x) => ({ simbolo: x.simbolo, pesoActual: r2(x.peso * 100), pesoInicial: r2(x.pesoCosto * 100), desvio: r2((x.peso - x.pesoCosto) * 100) }));
  const fuera = deriva.filter((d) => Math.abs(d.desvio) >= CONFIG.derivaPuntos * 100);
  const asig = fuera.length
    ? f(fuera.some((d) => Math.abs(d.desvio) >= CONFIG.derivaPuntos * 200) ? 'desfavorable' : 'mixta', fuera.map((d) => d.simbolo + ' ' + (d.desvio > 0 ? '+' : '') + d.desvio + ' pts').join(', ') + ' respecto del peso con que se invirtio.')
    : f('favorable', 'Ninguna posicion se ha desviado ' + CONFIG.derivaPuntos * 100 + ' puntos o mas de su peso inicial.');
  asig.datos = { deriva, referencia: 'peso_al_costo' };

  const filtros = { concentracion: conc, diversificacion: div, riesgo: riesgoF, salud: sal, desempeno: des, asignacion: asig };

  // Recomendaciones (siempre "estudiar", nunca ordenes ni importes)
  const rec = [];
  const add = (codigo, prioridad, titulo, detalle) => rec.push({ codigo, prioridad, titulo, detalle });
  if (N < CONFIG.minPosiciones || nEf < CONFIG.minNEfectivo) add('AMPLIAR_ACTIVOS', 'alta', 'Estudiar ampliar el numero de activos', 'La cartera tiene ' + N + ' posiciones (equivalen a ' + r2(nEf) + ' de igual peso). Una exposicion diversificada, evaluada aparte, tambien podria reducir la dependencia de pocas empresas.');
  if (conc.estado !== 'favorable' && N >= 3) add('REVISAR_CONCENTRACION', conc.estado === 'desfavorable' ? 'alta' : 'media', 'Revisar el peso de ' + filas[0].simbolo, 'Pesa ' + r2(top1 * 100) + ' % frente a una referencia de ' + r2(L * 100) + ' %. Considera dirigir los aportes nuevos a otras posiciones antes que vender.');
  if (div.estado === 'desfavorable' || div.estado === 'mixta') add('DIVERSIFICAR', div.estado === 'desfavorable' ? 'alta' : 'media', 'Buscar fuentes de rendimiento menos parecidas', div.motivo);
  if (riesgoF.estado === 'desfavorable') add('RIESGO_SUPERA_TOLERANCIA', 'alta', 'El riesgo historico supera tu tolerancia', riesgoF.motivo);
  if (sal.estado === 'desfavorable' || sal.estado === 'mixta') add('REVISAR_SALUD', sal.estado === 'desfavorable' ? 'alta' : 'media', 'Revisar posiciones en vigilancia', sal.motivo);
  if (des.estado === 'desfavorable') add('DESEMPENO_REAL', 'media', 'El rendimiento real es negativo', des.motivo);
  if (fuera.length) add('DERIVA', 'baja', 'Hay deriva respecto del peso inicial', asig.motivo);

  // Aportes: candidatas = por debajo de su peso inicial, sin alerta y que no rebasen el limite
  const saludBloquea = (s) => (salud && salud[s] && ['evaluar_reduccion'].includes(salud[s].accion)) || ['vigilancia', 'critica'].includes(estados.get(s));
  const candidatas = filas.filter((x) => x.peso < x.pesoCosto - 0.02 && x.peso < L * 0.9 && !saludBloquea(x.simbolo)).map((x) => x.simbolo);
  if (candidatas.length && conc.estado !== 'desfavorable') add('DIRIGIR_APORTES', 'media', 'Si aportas capital, estudia primero ' + candidatas.join(', '), 'Estan por debajo de su peso inicial, no estan en vigilancia y tienen margen frente al limite de concentracion. Es una idea para estudiar, no una orden; falta evaluar su negocio y el momento de entrada.');
  else if (conc.estado === 'desfavorable') add('APORTES_NO_CONCENTRAR', 'media', 'Evita aportar a la posicion mas pesada', 'Un aporte a ' + filas[0].simbolo + ' aumentaria la concentracion.');

  // Veredicto por reglas fijas
  const lista = Object.values(filtros);
  const evaluables = lista.filter((x) => x.estado !== 'insuficiente').length;
  const desf = lista.filter((x) => x.estado === 'desfavorable').length;
  const mix = lista.filter((x) => x.estado === 'mixta').length;
  let estado;
  if (evaluables < 3 || filtros.concentracion.estado === 'insuficiente') estado = 'no_evaluable';
  else if (desf >= 2 || filtros.concentracion.estado === 'desfavorable' || filtros.riesgo.estado === 'desfavorable') estado = 'desequilibrado';
  else if (desf >= 1 || mix >= 2) estado = 'ajustes_sugeridos';
  else estado = 'equilibrado';
  const titulos = { equilibrado: 'Portafolio equilibrado en esta evaluacion', ajustes_sugeridos: 'Se sugieren ajustes', desequilibrado: 'Portafolio desequilibrado', no_evaluable: 'No evaluable con los datos disponibles' };
  if (evaluables < lista.length) limitaciones.push((lista.length - evaluables) + ' de 6 filtros no se pudieron evaluar por datos insuficientes. Esa falta de datos no es un resultado negativo.');
  limitaciones.push('Volatilidad y caida maxima usan los pesos actuales sobre el historial reciente, no la trayectoria real de la cartera.');
  limitaciones.push('Los limites de referencia son propuestas configurables, no normas. Evaluacion orientativa: no certifica idoneidad ni reemplaza a un asesor registrado.');

  return {
    version: VERSION, veredicto: { estado, titulo: titulos[estado], texto: rec.filter((r) => r.prioridad === 'alta').map((r) => r.titulo).concat(estado === 'equilibrado' ? ['Sin desajustes materiales en los filtros evaluables.'] : []).join('. ') },
    resumen: { posiciones: N, valorTotal: r2(total), costoTotal: r2(costo) },
    posiciones: filas.map((x) => ({ simbolo: x.simbolo, industria: x.industria, peso: r2(x.peso * 100), rendimiento: r2(x.rendimiento) })),
    filtros, recomendaciones: rec, limitaciones, automatizarOperacion: false
  };
}

module.exports = { analizarCartera, retornosAlineados, correlacion, CONFIG, VERSION };
