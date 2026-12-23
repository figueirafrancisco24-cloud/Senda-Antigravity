'use strict';

function auditarAnalisis({
  resultado,
  paquete,
  contextoEntrada
}) {
  const errores = [];
  const observaciones = [];

  const evidencias = Array.isArray(paquete?.evidencias)
    ? paquete.evidencias
    : [];

  if (!resultado || typeof resultado !== 'object') {
    errores.push('No hay un resultado auditable.');
  }

  if (!evidencias.length) {
    errores.push('El paquete no contiene evidencias.');
  }

  const mapa = new Map();

  for (const evidencia of evidencias) {
    if (
      typeof evidencia.id !== 'string' ||
      !evidencia.id ||
      mapa.has(evidencia.id)
    ) {
      errores.push('Hay identificadores inválidos o duplicados.');
      continue;
    }

    if (evidencia.ticker !== paquete.empresa?.ticker) {
      errores.push(`La evidencia ${evidencia.id} tiene otro ticker.`);
    }

    mapa.set(evidencia.id, evidencia);
  }

  for (const campo of ['argumentosFavor', 'argumentosContra']) {
    const argumentos = resultado?.[campo];

    if (!Array.isArray(argumentos)) {
      errores.push(`El campo ${campo} no es una lista.`);
      continue;
    }

    for (const argumento of argumentos) {
      if (
        !Array.isArray(argumento.evidencias) ||
        !argumento.evidencias.length
      ) {
        errores.push('Hay un argumento sin referencias.');
        continue;
      }

      for (const id of argumento.evidencias) {
        if (!mapa.has(id)) {
          errores.push(`La referencia ${id} no existe en el paquete enviado.`);
        }
      }
    }
  }

  const cotizacion = mapa.get('cotizacion_01');
  const entrada = mapa.get('entrada_hipotetica_01');

  if (
    !cotizacion ||
    !Number.isFinite(cotizacion.valor) ||
    cotizacion.valor <= 0 ||
    cotizacion.unidad !== 'USD' ||
    !Number.isFinite(Date.parse(cotizacion.fechaDato))
  ) {
    errores.push('La cotización de referencia no es válida.');
  }

  if (
    !contextoEntrada ||
    ![15, 20, 25].includes(contextoEntrada.toleranciaPorAccion) ||
    contextoEntrada.unidadTolerancia !== 'porcentaje' ||
    contextoEntrada.perfil !== 'moderado'
  ) {
    errores.push('El contexto de entrada no conserva el perfil esperado.');
  }

  if (
    !entrada ||
    entrada.tipo !== 'calculo_del_sistema' ||
    !entrada.evidenciasOrigen?.includes('cotizacion_01')
  ) {
    errores.push('Falta la entrada hipotética con su evidencia de origen.');
  }

  if (contextoEntrada && entrada?.datos) {
    const campos = [
      'precioEntradaHipotetico',
      'fechaPrecioEntrada',
      'toleranciaPorAccion',
      'unidadTolerancia',
      'descensoHipoteticoPorAccion',
      'nivelReferenciaTolerancia'
    ];

    for (const campo of campos) {
      if (entrada.datos[campo] !== contextoEntrada[campo]) {
        errores.push(`La evidencia de entrada no coincide en ${campo}.`);
      }
    }

    const precioCentavos = Math.round(
      contextoEntrada.precioEntradaHipotetico * 100
    );

    const descensoCentavos = Math.round(
      precioCentavos * contextoEntrada.toleranciaPorAccion / 100
    );

    if (
      !Number.isSafeInteger(precioCentavos) ||
      precioCentavos <= 0 ||
      Math.round(contextoEntrada.descensoHipoteticoPorAccion * 100)
        !== descensoCentavos ||
      Math.round(contextoEntrada.nivelReferenciaTolerancia * 100)
        !== precioCentavos - descensoCentavos
    ) {
      errores.push('Los importes de entrada no coinciden con la tolerancia.');
    }

    if (
      cotizacion &&
      (
        precioCentavos !== Math.round(cotizacion.valor * 100) ||
        contextoEntrada.fechaPrecioEntrada !== cotizacion.fechaDato
      )
    ) {
      errores.push('La entrada no coincide con la cotización utilizada.');
    }
  }

  const tecnicos = evidencias.filter(
    item => item.tipo === 'indicador_tecnico'
  );

  const fechasTecnicas = new Set(
    tecnicos.map(item => item.fechaDato)
  );

  const fechaTecnica = fechasTecnicas.size === 1
    ? [...fechasTecnicas][0]
    : null;

  const fechaCotizacion = cotizacion?.fechaDato?.slice(0, 10);

  if (!contextoEntrada?.lecturaTecnica?.utilizable) {
    if (tecnicos.length) {
      errores.push('Se enviaron indicadores marcados como no utilizables.');
    }

    if (resultado?.lecturaTecnica !== 'insuficiente') {
      errores.push('La respuesta interpreta una lectura técnica no utilizable.');
    }
  } else {
    const esperados = [
      'tecnico_ema20',
      'tecnico_ema50',
      'tecnico_ema200',
      'tecnico_rsi14'
    ];

    if (
      !esperados.every(id => mapa.has(id)) ||
      fechasTecnicas.size !== 1 ||
      fechaTecnica !== contextoEntrada.lecturaTecnica.fecha
    ) {
      errores.push('La lectura técnica no conserva sus cuatro referencias y fecha.');
    }
  }

  if (
    fechaCotizacion &&
    fechaTecnica &&
    fechaCotizacion !== fechaTecnica
  ) {
    observaciones.push(
      'Cotización e indicadores tienen fechas diferentes.'
    );
  }

  if (
    contextoEntrada?.controles
      ?.comparacionNumericaPrecioMediasCertificada !== false ||
    contextoEntrada?.controles?.afirmarCruceActualPermitido !== false
  ) {
    errores.push('Se alteraron los controles de comparación precio/medias.');
  }

  if (
    paquete?.faltantes?.length &&
    !resultado?.datosFaltantes?.length
  ) {
    errores.push('La respuesta no reconoce información pendiente.');
  }

  return {
    version: '1.0',
    aprobado: errores.length === 0,
    errores: [...new Set(errores)],
    observaciones,
    basesComparacion: {
      fechaCotizacion: fechaCotizacion || null,
      fechaTecnica,
      compartenFecha: Boolean(
        fechaCotizacion &&
        fechaTecnica &&
        fechaCotizacion === fechaTecnica
      ),
      compatibilidadAjustesCertificada: false
    },
    alcance:
      'Auditoría mecánica de referencias, contexto y bases de comparación.',
    veracidadDeAfirmaciones: 'pendiente_de_revision'
  };
}

module.exports = { auditarAnalisis };
