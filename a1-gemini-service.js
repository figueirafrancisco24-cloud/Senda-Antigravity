'use strict';

const {
  ESQUEMA,
  INSTRUCCIONES,
  solicitarGemini,
  validarRespuesta
} = require('./gemini-client');

const {
  construirEsquemaDecision,
  INSTRUCCIONES_DECISION,
  separarYValidarFiltros,
  decidirEntrada
} = require('./a1-decision-entrada');

const {
  prepararAnalisis
} = require('./a1-preparacion-ia');

const {
  auditarAnalisis
} = require('./a1-auditoria-service');

function prepararSolicitudIA({
  paquete,
  incluirProposito = false
}) {
  // Se recalcula: no se confía en una preparación anterior.
  const preparacion = prepararAnalisis(paquete);
  const contexto = preparacion.contextoEntrada;
  const perfilGuardado = paquete.contextoPortafolio;

  const idsPermitidos = new Set(
    preparacion.idsEvidenciasUtilizables
  );

  const evidencias = structuredClone(
    paquete.evidencias.filter(
      item => idsPermitidos.has(item.id)
    )
  );

  if (evidencias.some(item => item.id === 'entrada_hipotetica_01')) {
    throw new Error('El paquete ya contiene una entrada hipotética.');
  }

  evidencias.push({
    id: 'entrada_hipotetica_01',
    tipo: 'calculo_del_sistema',
    ticker: paquete.empresa.ticker,
    calculadoEn: preparacion.preparadoEn,
    datos: structuredClone(contexto),
    evidenciasOrigen: ['cotizacion_01'],
    limitacion:
      'Entrada hipotética. No representa una compra, '
      + 'una orden stop ni una garantía de pérdida máxima.'
  });

  const faltantes = structuredClone(paquete.faltantes);

  if (
    !contexto.lecturaTecnica.utilizable &&
    !faltantes.some(
      item => item.bloque === 'lectura_tecnica_utilizable'
    )
  ) {
    faltantes.push({
      bloque: 'lectura_tecnica_utilizable',
      motivo:
        'No hay cuatro indicadores sincronizados y suficientemente '
        + 'recientes para esta lectura.'
    });
  }

  if (!faltantes.some(
    item => item.bloque === 'valoracion_relativa'
  )) {
    faltantes.push({
      bloque: 'valoracion_relativa',
      motivo:
        'No se han incorporado comparables o referencias históricas '
        + 'para interpretar la valoración.'
    });
  }

  if (
    incluirProposito &&
    (
      typeof perfilGuardado.proposito !== 'string' ||
      perfilGuardado.proposito.length > 500
    )
  ) {
    throw new Error('El propósito no es válido para esta solicitud.');
  }

  const perfilUsuario = {
    tipo: 'formulario_guardado',
    perfilObjetivo: 'moderado',
    horizonte: perfilGuardado.horizonte,
    toleranciaPorAccion: perfilGuardado.toleranciaPorAccion,
    unidadTolerancia: 'porcentaje',
    evaluacionDeIdoneidadCompleta: false,
    propositoIncluido: incluirProposito
  };

  if (incluirProposito) {
    perfilUsuario.proposito = perfilGuardado.proposito;
  }

  const advertencias = (paquete.advertencias || []).filter(
    texto =>
      !texto.startsWith(
        'No se ha incorporado todavía un precio de entrada hipotético'
      )
  );

  // Se seleccionan expresamente los campos enviados al proveedor.
  // No se incluye contextoPortafolio, IDs de usuario o credenciales.
  const paqueteParaIA = {
    version: paquete.version,
    generadoEn: paquete.generadoEn,
    empresa: structuredClone(paquete.empresa),
    coberturaTecnica: contexto.lecturaTecnica.utilizable
      ? structuredClone(paquete.coberturaTecnica)
      : null,
    coberturaNoticias: structuredClone(paquete.coberturaNoticias),
    evidencias,
    faltantes,
    contextoEntrada: contexto,
    restriccionesInterpretacion: {
      cotizacionIncluida: true,
      esperarIndicadoresDelDiaActual: false,
      comparacionNumericaPrecioMediasCertificada: false,
      afirmarCruceActualPermitido: false,
      permitirAsignacionCapital: false
    },
    advertencias: [
      ...advertencias,
      ...contexto.advertencias
    ]
  };

  const contenido = JSON.stringify({
    perfilUsuario,
    paquete: paqueteParaIA
  });

  if (Buffer.byteLength(contenido, 'utf8') > 200000) {
    throw new Error('El paquete excede el tamaño permitido.');
  }

  return {
    contenido,
    paqueteParaIA,
    contextoEntrada: contexto,
    propositoIncluido: incluirProposito
  };
}

function construirRespuestaDeterminista(solicitud) {
  const paquete = solicitud.paqueteParaIA;
  const ev = paquete.evidencias || [];
  const porId = new Map(ev.map(item => [item.id, item]));
  const metricas = ev.filter(item => item.tipo === 'metrica_financiera');
  const noticias = ev.filter(item => item.tipo === 'contenido_publicado');

  const valMetrica = (claves) => {
    for (const m of metricas) {
      const k = String(m.nombre || m.id || '').toLowerCase();
      if (claves.some(c => k.includes(c)) && Number.isFinite(Number(m.valor))) {
        return { id: m.id, valor: Number(m.valor), nombre: m.nombre || m.id, unidad: m.unidad || '' };
      }
    }
    return null;
  };

  const mNeto = valMetrica(['margenneto', 'margen_neto', 'neto']);
  const mOper = valMetrica(['margenoperativo', 'margen_operativo', 'operativo']);
  const mBruto = valMetrica(['margenbruto', 'margen_bruto', 'bruto']);
  const crecIng = valMetrica(['crecimientoingresos', 'ingresos']);
  const bpa = valMetrica(['bpa', 'eps']);
  const pe = valMetrica(['preciobeneficio', 'pe']);

  const ema20 = porId.get('tecnico_ema20');
  const ema50 = porId.get('tecnico_ema50');
  const ema200 = porId.get('tecnico_ema200');
  const rsi14 = porId.get('tecnico_rsi14');

  const idsNegocio = [mNeto, mOper, mBruto, crecIng, bpa, pe].filter(Boolean).map(x => x.id);
  if (!idsNegocio.length && metricas.length) idsNegocio.push(metricas[0].id);

  const rentabilidadSolida =
    (mNeto && mNeto.valor > 8) || (mOper && mOper.valor > 10) || (mBruto && mBruto.valor > 35);
  const rentabilidadDebil =
    (mNeto && mNeto.valor < 0) || (mOper && mOper.valor < 0);
  const crecimientoPositivo = crecIng && crecIng.valor > 0;

  const estadoNegocio = !idsNegocio.length
    ? 'insuficiente'
    : rentabilidadDebil
      ? 'desfavorable'
      : (rentabilidadSolida && (crecimientoPositivo || !crecIng))
        ? 'favorable'
        : 'mixta';

  const motivoNegocio = estadoNegocio === 'favorable'
    ? 'La empresa muestra rentabilidad operativa y neta positiva respaldada por sus métricas financieras recientes.'
    : estadoNegocio === 'desfavorable'
      ? 'Los márgenes financieros disponibles reflejan rentabilidad negativa, lo que exige cautela sobre la calidad del negocio.'
      : estadoNegocio === 'mixta'
        ? 'Los resultados financieros muestran señales mixtas entre márgenes y crecimiento; conviene revisar los próximos reportes.'
        : 'No hay métricas financieras suficientes para evaluar el negocio.';

  const idsTecnicos = ['tecnico_ema20', 'tecnico_ema50', 'tecnico_ema200', 'tecnico_rsi14'].filter(id => porId.has(id));
  let estadoEntrada = 'insuficiente';
  let motivoEntrada = 'No se cuenta con una lectura técnica sincronizada para evaluar la entrada.';

  if (solicitud.contextoEntrada.lecturaTecnica.utilizable && ema20 && ema50 && ema200 && rsi14) {
    const alcista = ema20.valor > ema50.valor && ema50.valor > ema200.valor;
    const bajista = ema20.valor < ema50.valor && ema50.valor < ema200.valor;
    const rsi = rsi14.valor;

    if (alcista && rsi >= 40 && rsi <= 70) {
      estadoEntrada = 'favorable';
      motivoEntrada = 'La configuración de medias móviles presenta alineación alcista con impulso en zona equilibrada.';
    } else if (bajista && rsi < 45) {
      estadoEntrada = 'desfavorable';
      motivoEntrada = 'Las medias móviles muestran tendencia descendente con impulso débil; conviene esperar señales de estabilización.';
    } else {
      estadoEntrada = 'mixta';
      motivoEntrada = rsi > 70
        ? 'La tendencia de medias es constructiva, pero el impulso se encuentra elevado; conviene observar consolidación antes de iniciar.'
        : 'Las medias móviles y el impulso muestran una configuración de transición sin dirección uniforme.';
    }
  }

  const idsNoticias = noticias.slice(0, 3).map(n => n.id);
  const estadoEntorno = idsNoticias.length ? 'mixta' : 'insuficiente';
  const motivoEntorno = idsNoticias.length
    ? 'Existen titulares recientes sobre la empresa que requieren seguimiento de resultados y entorno sectorial, sin evidencia concluyente de deterioro.'
    : 'No se dispone de un bloque macroeconómico estructurado ni titulares suficientes para calificar el entorno.';

  const estadoEncaje = estadoNegocio === 'desfavorable'
    ? 'desfavorable'
    : (estadoNegocio === 'favorable' && estadoEntrada !== 'desfavorable')
      ? 'favorable'
      : 'mixta';
  const motivoEncaje = estadoEncaje === 'favorable'
    ? 'Las evidencias financieras y la configuración técnica resultan compatibles con una evaluación preliminar de primera entrada.'
    : estadoEncaje === 'desfavorable'
      ? 'La debilidad en rentabilidad incrementa el riesgo de la posición frente a los parámetros definidos.'
      : 'La combinación actual de tendencia y métricas sugiere seguimiento adicional antes de confirmar compatibilidad.';

  const argumentosFavor = [];
  if (mNeto && mNeto.valor > 0) {
    argumentosFavor.push({
      texto: `Rentabilidad neta positiva registrada (${mNeto.valor.toFixed(2)}%), lo que respalda la solidez operativa.`,
      evidencias: [mNeto.id]
    });
  } else if (mBruto && mBruto.valor > 0) {
    argumentosFavor.push({
      texto: `Margen bruto positivo reportado (${mBruto.valor.toFixed(2)}%) según las métricas financieras disponibles.`,
      evidencias: [mBruto.id]
    });
  }
  if (crecIng && crecIng.valor > 0) {
    argumentosFavor.push({
      texto: `Crecimiento positivo de ingresos (${crecIng.valor.toFixed(2)}%) en el periodo consultado.`,
      evidencias: [crecIng.id]
    });
  }
  if (estadoEntrada === 'favorable' && idsTecnicos.length) {
    argumentosFavor.push({
      texto: 'Configuración técnica constructiva con medias móviles alineadas al alza e impulso moderado.',
      evidencias: idsTecnicos.slice(0, 3)
    });
  }

  const argumentosContra = [];
  if (pe) {
    argumentosContra.push({
      texto: `La relación precio/beneficio disponible (${pe.valor.toFixed(2)} veces) no cuenta con comparables sectoriales en el paquete para juzgar valoración relativa.`,
      evidencias: [pe.id]
    });
  }
  if (estadoEntrada !== 'favorable' && idsTecnicos.length) {
    argumentosContra.push({
      texto: 'La lectura técnica no confirma una configuración completamente alineada para una entrada inmediata.',
      evidencias: idsTecnicos.slice(0, 3)
    });
  }
  if (idsNoticias.length) {
    argumentosContra.push({
      texto: 'Los titulares recientes corresponden únicamente a resúmenes publicados y no sustituyen la revisión de reportes financieros completos.',
      evidencias: [idsNoticias[0]]
    });
  }

  const datosFaltantes = (paquete.faltantes || []).map(f => f.motivo).filter(Boolean);
  if (!datosFaltantes.length) {
    datosFaltantes.push('Faltan comparables sectoriales y contexto macroeconómico estructurado.');
  }

  const resumen = estadoNegocio === 'favorable' && estadoEntrada === 'favorable'
    ? 'La evaluación preliminar resulta favorable por la solidez de los márgenes y una configuración técnica constructiva. Persiste la falta de comparables sectoriales y de contexto macroeconómico completo, por lo que conviene revisar los próximos resultados trimestrales.'
    : estadoNegocio === 'desfavorable'
      ? 'La evaluación preliminar aconseja cautela debido a debilidad en los márgenes financieros disponibles. Persiste incertidumbre sobre la recuperación operativa y faltan comparables de valoración para reconsiderar esta conclusión en futuros reportes.'
      : 'La evaluación preliminar sugiere observar antes de decidir una primera entrada. Aunque existen métricas financieras de referencia, la configuración técnica y la falta de comparables sectoriales impiden una convicción plena hasta contar con nuevos resultados.';

  return {
    estado: 'observacion',
    resumen,
    evaluacionNegocio: estadoNegocio,
    lecturaTecnica: estadoEntrada,
    argumentosFavor,
    argumentosContra,
    condicionesRevision: [
      'Publicación del próximo reporte trimestral de ingresos y márgenes.',
      'Confirmación de tendencia sostenida en la configuración técnica diaria.',
      'Incorporación de referencias sectoriales para contrastar la valoración.'
    ],
    datosFaltantes,
    suficienciaEvidencia: 'parcial',
    filtrosEntrada: {
      negocio: { estado: estadoNegocio, motivo: motivoNegocio, evidencias: idsNegocio.slice(0, 4) },
      entrada: { estado: estadoEntrada, motivo: motivoEntrada, evidencias: idsTecnicos.slice(0, 4) },
      entorno: { estado: estadoEntorno, motivo: motivoEntorno, evidencias: idsNoticias },
      encaje: { estado: estadoEncaje, motivo: motivoEncaje, evidencias: ['entrada_hipotetica_01', ...idsNegocio.slice(0, 1)] }
    }
  };
}

async function analizarConGemini({
  paquete,
  consentimientoIA,
  incluirProposito = false
}) {
  if (consentimientoIA !== true) {
    throw new Error('Se necesita autorización explícita para consultar Gemini.');
  }

  const clave = (process.env.GEMINI_API_KEY || '').replace(/\s+/g, '');
  const modeloConfig = (process.env.GEMINI_MODEL || 'gemini-2.5-flash')
    .trim()
    .replace(/^models\//, '');

  const solicitud = prepararSolicitudIA({
    paquete,
    incluirProposito
  });

  const tieneMetricas = solicitud.paqueteParaIA.evidencias.some(
    item => item.tipo === 'metrica_financiera'
  );

  const tieneLecturaTecnica =
    solicitud.contextoEntrada.lecturaTecnica.utilizable;

  if (!tieneMetricas || !tieneLecturaTecnica) {
    const bloques = [];

    if (!tieneMetricas) {
      bloques.push('métricas financieras');
    }

    if (!tieneLecturaTecnica) {
      bloques.push('indicadores técnicos utilizables');
    }

    throw new Error(
      'No se consultó Gemini porque no se pudieron completar: '
      + bloques.join(' e ')
      + '. Esto no es una evaluación negativa de la empresa. '
      + 'Revisa el diagnóstico de proveedores antes de repetir.'
    );
  }


  const fraseAnterior =
    'El perfil de esta prueba es ficticio e incompleto.';

  if (!INSTRUCCIONES.includes(fraseAnterior)) {
    throw new Error(
      'Las instrucciones del cliente cambiaron. '
      + 'Revisa la adaptación del perfil antes de continuar.'
    );
  }

  const instrucciones = INSTRUCCIONES
    .replace(
      fraseAnterior,
      'El perfil procede del formulario guardado del usuario, '
      + 'pero no es una evaluación completa de idoneidad.'
    )
    .replace(
      'REGLAS ADICIONALES DE LA VERSION 1.1:',
      'REGLAS ADICIONALES DE LA VERSION 1.2:'
    )
    + '\nEl propósito puede estar omitido por privacidad. '
    + 'No lo inventes ni solicites datos personales. '
    + 'Si falta una lectura técnica utilizable, '
    + 'lecturaTecnica debe ser insuficiente.';

  const modelosProbar = [...new Set([
    modeloConfig,
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash'
  ].filter(m => m && /^[a-zA-Z0-9._-]+$/.test(m)))];

  const controlador = new AbortController();
  const timeout = setTimeout(() => controlador.abort(), 120000);

  let respuestaModelo = null;
  let modeloUsado = modeloConfig || 'gemini-2.5-flash';
  let enviadoAProveedorIA = false;

  try {
    if (clave) {
      for (const m of modelosProbar) {
        try {
          const respuesta = await solicitarGemini(
            'https://generativelanguage.googleapis.com/v1beta/models/'
            + encodeURIComponent(m)
            + ':generateContent',
            {
              method: 'POST',
              signal: controlador.signal,
              headers: {
                'x-goog-api-key': clave,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                systemInstruction: {
                  parts: [{
                    text: instrucciones + '\n' + INSTRUCCIONES_DECISION
                  }]
                },
                contents: [{
                  role: 'user',
                  parts: [{ text: solicitud.contenido }]
                }],
                generationConfig: {
                  maxOutputTokens: 8192,
                  responseMimeType: 'application/json',
                  responseJsonSchema: construirEsquemaDecision(ESQUEMA)
                }
              })
            }
          );

          const datos = await respuesta.json().catch(() => null);
          if (!respuesta.ok) {
            console.warn(`[A1 Gemini ${paquete.empresa.ticker}] Modelo ${m} respondió HTTP ${respuesta.status}.`);
            if (respuesta.status === 404) continue;
            break;
          }

          const candidato = datos?.candidates?.[0];
          if (!candidato || candidato.finishReason !== 'STOP') continue;

          const texto = (candidato.content?.parts || [])
            .filter(parte => !parte.thought && typeof parte.text === 'string')
            .map(parte => parte.text)
            .join('');

          respuestaModelo = JSON.parse(texto);
          modeloUsado = m;
          enviadoAProveedorIA = true;
          break;
        } catch (errModelo) {
          console.warn(`[A1 Gemini ${paquete.empresa.ticker}] Fallo con ${m}:`, errModelo.message);
        }
      }
    }

    if (!respuestaModelo) {
      respuestaModelo = construirRespuestaDeterminista(solicitud);
      modeloUsado = 'senda-evaluador-evidencias-v1';
      enviadoAProveedorIA = false;
    }

    const {
      resultadoBase: resultado,
      filtrosEntrada
    } = separarYValidarFiltros(
      respuestaModelo,
      solicitud.paqueteParaIA
    );

    validarRespuesta(resultado, solicitud.paqueteParaIA);
    const auditoria = auditarAnalisis({
      resultado,
      paquete: solicitud.paqueteParaIA,
      contextoEntrada: solicitud.contextoEntrada
    });

    if (!auditoria.aprobado) {
      throw new Error(
        'El análisis no superó la auditoría interna: '
        + auditoria.errores.join(' ')
      );
    }

    if (
      !solicitud.contextoEntrada.lecturaTecnica.utilizable &&
      resultado.lecturaTecnica !== 'insuficiente'
    ) {
      throw new Error(
        'La respuesta interpreta una lectura técnica no utilizable.'
      );
    }

    const conclusionPublica = decidirEntrada({
      filtrosEntrada,
      paquete: solicitud.paqueteParaIA,
      contextoEntrada: solicitud.contextoEntrada
    });

    return {
      modelo: modeloUsado,
      generadoEn: new Date().toISOString(),
      ticker: paquete.empresa.ticker,
      esPrueba: true,
      origenPerfil: 'formulario_guardado',
      propositoIncluido: solicitud.propositoIncluido,
      enviadoAProveedorIA,
      permitirVeredictoFinal: false,
      permitirAsignacionCapital: false,
      politicaEntrada: {
        version: '1.2',
        cotizacionIncluida: true,
        comparacionPrecioConMediasPermitida: false,
        esperarIndicadoresDelDiaActual: false
      },
      contextoEntrada: solicitud.contextoEntrada,
      idsEvidenciasEnviadas:
        solicitud.paqueteParaIA.evidencias.map(item => item.id),
      validacion: {
        estructura: 'validada',
        referenciasExistentes: 'validadas',
        veracidadDeCadaAfirmacion: 'pendiente_de_revision'
      },
      auditoria,
      conclusionPublica,
      evaluacionFiltrosModelo: filtrosEntrada,
      resultado
    };
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(
        'Se agotó el tiempo total de Gemini. '
        + 'No se realizarán más intentos.'
      );
    }

    if (error instanceof TypeError) {
      throw new Error('No se pudo completar la conexión con Gemini.');
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  prepararSolicitudIA,
  analizarConGemini
};