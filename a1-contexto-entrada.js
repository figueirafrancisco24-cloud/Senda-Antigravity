'use strict';

const TOLERANCIAS = [15, 20, 25];
const MAX_ANTIGUEDAD_TECNICA_DIAS = 7;

function fechaCalendarioValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return false;
  }

  const fecha = new Date(valor + 'T00:00:00Z');

  return !Number.isNaN(fecha.getTime())
    && fecha.toISOString().slice(0, 10) === valor;
}

function construirContextoEntrada({
  paquete,
  toleranciaPorAccion,
  ahora = new Date()
}) {
  if (!TOLERANCIAS.includes(toleranciaPorAccion)) {
    throw new Error('La tolerancia debe ser 15, 20 o 25.');
  }

  if (!Array.isArray(paquete?.evidencias)) {
    throw new Error('El paquete de evidencias es inválido.');
  }

  const cotizacion = paquete.evidencias.find(
    item => item.id === 'cotizacion_01'
  );

  if (
    !cotizacion ||
    typeof cotizacion.valor !== 'number' ||
    !Number.isFinite(cotizacion.valor) ||
    cotizacion.valor <= 0 ||
    cotizacion.unidad !== 'USD'
  ) {
    throw new Error('Se necesita una cotización válida en USD.');
  }

  const fechaCotizacion = new Date(cotizacion.fechaDato);

  if (
    Number.isNaN(fechaCotizacion.getTime()) ||
    fechaCotizacion.getTime() > ahora.getTime() + 5 * 60000
  ) {
    throw new Error('La fecha de la cotización no es válida.');
  }

  const precioEntrada = cotizacion.valor;

  const nivelTolerancia = Number((
    precioEntrada * (1 - toleranciaPorAccion / 100)
  ).toFixed(2));

  const idsTecnicos = [
    'tecnico_ema20',
    'tecnico_ema50',
    'tecnico_ema200',
    'tecnico_rsi14'
  ];

  const tecnicos = idsTecnicos.map(id =>
    paquete.evidencias.find(item => item.id === id)
  );

  const completos = tecnicos.every(item =>
    item &&
    typeof item.valor === 'number' &&
    Number.isFinite(item.valor) &&
    item.intervalo === 'daily' &&
    fechaCalendarioValida(item.fechaDato)
  );

  const fechas = completos
    ? new Set(tecnicos.map(item => item.fechaDato))
    : new Set();

  const fechaTecnica = fechas.size === 1
    ? [...fechas][0]
    : null;

  const hoyUTC = ahora.toISOString().slice(0, 10);

  const antiguedadDias = fechaTecnica
    ? Math.floor(
        (
          Date.parse(hoyUTC + 'T00:00:00Z') -
          Date.parse(fechaTecnica + 'T00:00:00Z')
        ) / 86400000
      )
    : null;

  const lecturaTecnicaUtilizable =
    completos &&
    fechas.size === 1 &&
    antiguedadDias >= 0 &&
    antiguedadDias <= MAX_ANTIGUEDAD_TECNICA_DIAS;

  const advertencias = [
    'El precio es un supuesto de entrada, no una compra ejecutada.',
    'El nivel de tolerancia no garantiza una pérdida máxima.',
    'La antigüedad técnica se mide en días naturales, no en sesiones.',
    'No se verifica aquí el calendario de cierre de cada sesión.',
    'No se ha certificado la compatibilidad de ajustes entre proveedores.'
  ];

  if (!lecturaTecnicaUtilizable) {
    advertencias.push(
      'La lectura técnica está incompleta, desincronizada o demasiado antigua.'
    );
  }

  if (
    fechaTecnica &&
    fechaCotizacion.toISOString().slice(0, 10) !== fechaTecnica
  ) {
    advertencias.push(
      'La cotización y los indicadores corresponden a fechas diferentes. '
      + 'Eso no impide describir la última lectura técnica, '
      + 'pero no demuestra un cruce en la sesión actual.'
    );
  }

  return {
    perfil: 'moderado',
    moneda: 'USD',
    precioEntradaHipotetico: precioEntrada,
    fechaPrecioEntrada: cotizacion.fechaDato,
    toleranciaPorAccion,
    unidadTolerancia: 'porcentaje',
    descensoHipoteticoPorAccion: Number(
    (precioEntrada - nivelTolerancia).toFixed(2)
    ),
    nivelReferenciaTolerancia: nivelTolerancia,

    lecturaTecnica: {
      utilizable: lecturaTecnicaUtilizable,
      fecha: fechaTecnica,
      antiguedadDias,
      limiteAntiguedadDias: MAX_ANTIGUEDAD_TECNICA_DIAS,
      esperarIndicadoresDelDiaActual: false
    },

    controles: {
      comparacionNumericaPrecioMediasCertificada: false,
      afirmarCruceActualPermitido: false,
      representaCompraReal: false,
      garantizaPerdidaMaxima: false
    },

    advertencias
  };
}

module.exports = {
  construirContextoEntrada
};