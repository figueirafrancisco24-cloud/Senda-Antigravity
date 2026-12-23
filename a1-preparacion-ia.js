'use strict';

function prepararAnalisis(paquete, ahora = new Date()) {
  const perfil = paquete?.contextoPortafolio;

  if (
    !paquete?.empresa?.ticker ||
    !Array.isArray(paquete.evidencias) ||
    !Array.isArray(paquete.faltantes) ||
    perfil?.origen !== 'postgresql' ||
    perfil.perfilObjetivo !== 'moderado' ||
    perfil.unidadTolerancia !== 'porcentaje' ||
    ![15, 20, 25].includes(perfil.toleranciaPorAccion) ||
    !['3-5', '5-7', '7-10'].includes(perfil.horizonte)
  ) {
    throw new Error('El paquete no contiene un perfil guardado válido.');
  }

  const cotizaciones = paquete.evidencias.filter(
    item => item.id === 'cotizacion_01'
  );

  const cotizacion = cotizaciones[0];

  if (
    cotizaciones.length !== 1 ||
    cotizacion.ticker !== paquete.empresa.ticker ||
    cotizacion.unidad !== 'USD' ||
    paquete.empresa.moneda !== 'USD' ||
    !Number.isFinite(cotizacion.valor) ||
    cotizacion.valor <= 0 ||
    !Number.isFinite(Date.parse(cotizacion.fechaDato))
  ) {
    throw new Error('No hay una cotización USD válida y fechada.');
  }

  const fechaCotizacionMs = Date.parse(cotizacion.fechaDato);

    if (fechaCotizacionMs > ahora.getTime() + 5 * 60000) {
    throw new Error('La cotización contiene una fecha futura no admitida.');
    }

  const precioCentavos = Math.round(cotizacion.valor * 100);

  if (!Number.isSafeInteger(precioCentavos) || precioCentavos <= 0) {
    throw new Error('El precio de referencia no es válido.');
  }

  const tolerancia = perfil.toleranciaPorAccion;

  const descensoCentavos = Math.round(
    precioCentavos * tolerancia / 100
  );

  const idsTecnicos = [
    'tecnico_ema20',
    'tecnico_ema50',
    'tecnico_ema200',
    'tecnico_rsi14'
  ];

  const indicadores = idsTecnicos.map(id => {
    const coincidencias = paquete.evidencias.filter(
      item => item.id === id
    );

    return coincidencias.length === 1
      ? coincidencias[0]
      : null;
  });

  const fechaTecnica = paquete.coberturaTecnica?.fechaAnalisis;
  const fechaTecnicaMs = typeof fechaTecnica === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(fechaTecnica)
      ? Date.parse(fechaTecnica + 'T00:00:00Z')
      : NaN;

  const fechaValida = Number.isFinite(fechaTecnicaMs)
    && new Date(fechaTecnicaMs).toISOString().slice(0, 10)
      === fechaTecnica;

  const hoyUTC = Date.UTC(
    ahora.getUTCFullYear(),
    ahora.getUTCMonth(),
    ahora.getUTCDate()
  );

  const antiguedadDias = fechaValida
    ? Math.floor((hoyUTC - fechaTecnicaMs) / 86400000)
    : null;

  const sincronizados = fechaValida && indicadores.every(
    (item, indice) =>
      item?.tipo === 'indicador_tecnico' &&
      item.ticker === paquete.empresa.ticker &&
      item.fechaDato === fechaTecnica &&
      item.intervalo === 'daily' &&
      item.serieSolicitada === 'close' &&
      Number.isFinite(item.valor) &&
      (
        idsTecnicos[indice] === 'tecnico_rsi14'
          ? item.valor >= 0 && item.valor <= 100
          : item.valor > 0
      )
  );

  const lecturaUtilizable = sincronizados
    && antiguedadDias >= 1
    && antiguedadDias <= 7;

  const contextoEntrada = {
    perfil: 'moderado',
    moneda: 'USD',
    precioEntradaHipotetico: precioCentavos / 100,
    fechaPrecioEntrada: cotizacion.fechaDato,
    toleranciaPorAccion: tolerancia,
    unidadTolerancia: 'porcentaje',
    descensoHipoteticoPorAccion: descensoCentavos / 100,
    nivelReferenciaTolerancia:
      (precioCentavos - descensoCentavos) / 100,
    lecturaTecnica: {
      utilizable: lecturaUtilizable,
      fecha: fechaValida ? fechaTecnica : null,
      antiguedadDias,
      limiteAntiguedadDias: 7,
      esperarIndicadoresDelDiaActual: false
    },
    controles: {
      comparacionNumericaPrecioMediasCertificada: false,
      afirmarCruceActualPermitido: false,
      representaCompraReal: false,
      garantizaPerdidaMaxima: false
    },
    advertencias: [
      'El precio de entrada es hipotético, no una compra ejecutada.',
      'El precio y los importes por acción se redondean a centavos.',
      'La tolerancia es porcentual; su equivalente monetario se muestra por separado.',
      'El nivel de referencia no es una orden stop ni garantiza una pérdida máxima.',
      'La antigüedad técnica se mide en días naturales con referencia UTC.',
      'No se verifica aquí el calendario de cierre de cada sesión.',
      'No se certifica la compatibilidad de ajustes entre proveedores.'
    ]
  };

  const ids = paquete.evidencias.map(item => item.id);

  if (
    ids.some(id => typeof id !== 'string' || !id) ||
    new Set(ids).size !== ids.length
  ) {
    throw new Error('Hay identificadores de evidencias inválidos o repetidos.');
  }

  const idsUtilizables = paquete.evidencias
    .filter(item =>
      lecturaUtilizable || item.tipo !== 'indicador_tecnico'
    )
    .map(item => item.id);

  return {
    version: '1.0',
    preparadoEn: ahora.toISOString(),
    origenPerfil: 'formulario_guardado',
    contextoEntrada,
    idsEvidenciasUtilizables: idsUtilizables,
    lecturaTecnicaExcluida: !lecturaUtilizable,
    enviadoAProveedorIA: false,
    permitirVeredictoFinal: false,
    permitirAsignacionCapital: false
  };
}

module.exports = { prepararAnalisis };