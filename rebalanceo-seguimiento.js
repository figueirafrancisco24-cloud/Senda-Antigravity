 'use strict';
const DIA_MS = 86400000;
const FINITO = n => typeof n === 'number' && Number.isFinite(n);
function fechaValida(f) {
  if (typeof f !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(f + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === f;
}
function crearSeguimiento({portafolio, activos, lotes, series, hoy}) {
  if (!fechaValida(hoy)) throw new Error('Fecha de seguimiento inválida.');
  const tolerancia = Number(portafolio.riesgo);
  const limiteValido = [15, 20, 25].includes(tolerancia);
  const simbolos = [...new Set([...activos.map(a=>a.simbolo), ...lotes.map(l=>l.simbolo)])];
  const posiciones = simbolos.map(simbolo => {
    const compras = lotes.filter(l=>l.simbolo === simbolo && fechaValida(l.fecha) && l.fecha <= hoy);
    const datosValidos = compras.length > 0 && compras.every(l=>FINITO(l.monto) && l.monto>0 && FINITO(l.cantidad) && l.cantidad>0);
    const invertido = datosValidos ? compras.reduce((s,l)=>s+l.monto,0) : null;
    const cantidad = datosValidos ? compras.reduce((s,l)=>s+l.cantidad,0) : null;
    const serie = series[simbolo];
    const precio = serie?.actual;
    const fechaPrecio = serie?.fechaActual;
    const edad = fechaValida(fechaPrecio) ? (Date.parse(hoy+'T00:00:00Z')-Date.parse(fechaPrecio+'T00:00:00Z'))/DIA_MS : NaN;
    const precioValido = FINITO(precio) && precio>0 && Number.isFinite(edad) && edad>=0 && edad<=7;
    let estado = 'no_evaluable';
    let rendimiento = null;
    let motivo;
    if (!limiteValido) motivo = 'No hay una tolerancia válida para calcular los umbrales.';
    else if (!datosValidos) motivo = 'No hay lotes completos y válidos para medir esta posición.';
    else if (!precioValido) motivo = 'Falta un precio de mercado válido y fechado, de antigüedad máxima de siete días. No se sustituye por el precio de compra.';
    else {
      rendimiento = (cantidad*precio/invertido-1)*100;
      const eps = 1e-9;
      estado = rendimiento <= -tolerancia+eps ? 'critica'
        : rendimiento <= -tolerancia/2+eps ? 'vigilancia' : 'ordinario';
      motivo = estado === 'critica'
        ? 'La pérdida alcanzó o excedió la tolerancia. Requiere revisión prioritaria; no implica vender automáticamente.'
        : estado === 'vigilancia'
          ? 'La pérdida alcanzó la mitad de la tolerancia. Inicia vigilancia; no implica que convenga rebalancear.'
          : 'La posición no alcanza el umbral de pérdida que activa vigilancia.';
    }
    return {simbolo,estado,rendimiento,precio:precioValido?precio:null,fechaPrecio:precioValido?fechaPrecio:null,
      invertido,cantidad,precioPromedio:datosValidos?invertido/cantidad:null,
      tolerancia:limiteValido?tolerancia:null,umbralVigilancia:limiteValido?-tolerancia/2:null,
      umbralCritico:limiteValido?-tolerancia:null,
      requiereSalud:['vigilancia','critica'].includes(estado),
      evaluacionSalud:estado==='ordinario'?'no_activada':estado==='no_evaluable'?'datos_insuficientes':'pendiente',
      veredicto:null, destino:null, automatizarOperacion:false,motivo};
  });
  const prioridad={critica:0,vigilancia:1,no_evaluable:2,ordinario:3};
  const items=posiciones.filter(p=>p.estado!=='ordinario')
    .sort((a,b)=>prioridad[a.estado]-prioridad[b.estado] || (a.rendimiento??0)-(b.rendimiento??0))
    .map(p=>({ticker:p.simbolo,pct:p.rendimiento,estado:p.estado,motivo:p.motivo+
      (p.requiereSalud?' Evaluación de salud pendiente; todavía no hay un veredicto de mantener, reducir o aumentar.':''),destino:null}));
  return {version:'seguimiento-1',fechaEvaluacion:hoy,base:'coste_de_lotes_registrados',
    criterioPrecio:'Precio de mercado fechado con antigüedad máxima de siete días naturales.',
    posiciones,items,automatizarOperacion:false,
    advertencias:['Los costes reconstruidos con precios históricos son referencias, no ejecuciones verificadas.',
    'Este bloque clasifica la pérdida. No analiza noticias ni emite recomendaciones financieras.',
    'La vigilancia funciona cuando se solicita el análisis; no es un monitor continuo con la página cerrada.']};
}
module.exports={crearSeguimiento};
