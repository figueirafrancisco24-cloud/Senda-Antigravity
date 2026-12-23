'use strict';

const CLAVES = ['negocio', 'entrada', 'entorno', 'encaje'];
const ESTADOS = ['favorable', 'mixta', 'desfavorable', 'insuficiente'];

function construirEsquemaDecision(base) {
  const esquema = structuredClone(base);
  const filtro = {
    type: 'object',
    properties: {
      estado: { type: 'string', enum: ESTADOS },
      motivo: { type: 'string' },
      evidencias: { type: 'array', items: { type: 'string' } }
    },
    required: ['estado', 'motivo', 'evidencias'],
    additionalProperties: false
  };
  esquema.properties.filtrosEntrada = {
    type: 'object',
    properties: Object.fromEntries(CLAVES.map(clave => [clave, structuredClone(filtro)])),
    required: CLAVES,
    additionalProperties: false
  };
  esquema.required.push('filtrosEntrada');
  return esquema;
}

const INSTRUCCIONES_DECISION = `
CONTRATO ADICIONAL DE EVALUACION DE ENTRADA, VERSION 1.1:
Devuelve tambien filtrosEntrada con exactamente negocio, entrada, entorno y encaje.
Cada filtro tiene estado, motivo y evidencias.
Estados: favorable, mixta, desfavorable o insuficiente.
El motivo sera una explicacion concreta, en espanol natural, de hasta 280 caracteres.
No menciones al modelo, al prototipo, al JSON ni IDs tecnicos dentro del motivo.
Los IDs se incluyen exclusivamente en evidencias.
Un filtro favorable o desfavorable necesita referencias reales del paquete.
Una referencia existente no demuestra por si sola que una afirmacion sea verdadera.

NEGOCIO: resultados, calidad del negocio y valoracion disponible.
La ausencia de comparables sectoriales o historicos no obliga a utilizar
mixta o insuficiente ni impide por si sola una conclusion favorable.
No califiques un P/E como barato o caro sin referencias o una metodologia.
Justifica el estado con las evidencias efectivamente disponibles.
No conviertas la ausencia de comparables en el motivo principal de espera.

ALCANCE: primera entrada en una accion individual.
No se evalua aqui el riesgo conjunto de una cartera ni se asigna capital.
La ausencia de posiciones previas no es un impedimento para esta evaluacion.

ENTRADA: evalua las condiciones de entrada con las evidencias disponibles.
Respeta las restricciones de comparacion entre precios y medias.
No inventes precios objetivo, cruces, soportes ni umbrales.
Una lectura tecnica utilizable no demuestra por si sola una entrada favorable.

ENTORNO: explica los riesgos macroeconomicos y sectoriales que tengan
una relacion concreta con la empresa y esten respaldados por el paquete.
No infieras condiciones actuales de la economia usando conocimiento externo.
Si no hay evidencia suficiente, utiliza insuficiente, sin convertir la
ausencia de un bloque macroeconomico en una razon automatica para esperar.
Un entorno mixto no equivale por si solo a una entrada desfavorable.

ENCAJE: evalua exclusivamente la compatibilidad de esta accion con el
horizonte y la tolerancia declarados, considerando los riesgos disponibles.
No evalúes concentracion, correlaciones ni diversificacion de una cartera.
No declares encaje favorable solo porque el perfil se denomina moderado.
La tolerancia declarada no es una perdida maxima garantizada.
Utiliza entrada_hipotetica_01 como referencia del contexto, cuando corresponda.

Si un filtro justifica posponer la entrada, explica que evidencia o condicion
concreta permitiria reconsiderarla dentro de su motivo, sin inventar cifras.
No conviertas un dato complementario ausente en una condicion imposible
de satisfacer. No fuerces una conclusion favorable.

REDACCION DE LOS MOTIVOS:

Los motivos deben analizar la accion, no describir el formulario del usuario.
No repitas su horizonte, tolerancia declarada ni los importes calculados.
No uses la ausencia de una cartera previa como argumento contrario.

NEGOCIO:
Explica el hallazgo financiero mas relevante y su significado para la tesis.
Si hay una debilidad material sustentada, incluyela.
No te limites a enumerar metricas.
No conviertas la falta de comparables en una prueba de sobrevaloracion.

ENTRADA:
Explica expresamente que favorece o dificulta iniciar la posicion.
Interpreta la configuracion de las medias y el impulso disponibles,
respetando las restricciones del paquete.
No basta con indicar que existen indicadores o que son utilizables.
Si el estado es mixta, desfavorable o insuficiente, el motivo debe
identificar la objecion o limitacion concreta que afecta a la entrada.
Cuando sea posible, indica que evidencia observable permitiria revisarla.
No inventes un retroceso necesario, un precio objetivo o un cruce futuro.

ENTORNO:
Si existe un riesgo relevante sustentado, explica como podria afectar
al negocio. No presentes una hipotesis como un efecto demostrado.
No uses "falta contexto macroeconomico" como sustituto del analisis.

ENCAJE:
No describas el perfil ni repitas que tiene una tolerancia definida.
Si hay incompatibilidad o informacion esencial insuficiente, explica
que riesgo especifico de la accion impide evaluar su compatibilidad.
No uses diversificacion, posiciones previas ni riesgo conjunto de cartera,
porque estan fuera del alcance de esta primera entrada.
No declares incompatibilidad basandote unicamente en una beta aislada.

No inventes argumentos contrarios para equilibrar el texto.
Si la evidencia disponible no demuestra un obstaculo, no afirmes que existe.

No utilices insuficiente o desfavorable como sinonimos.
La falta de datos no es una prueba negativa sobre una empresa.
El servidor aplicara una politica de decision a los cuatro filtros. No emitas ordenes.
Conserva los argumentos referenciados, condicionesRevision y datosFaltantes internamente.
El resumen sigue respetando el limite, las unidades y las restricciones anteriores.
`;

function separarYValidarFiltros(respuesta, paquete) {
  if (!respuesta || typeof respuesta !== 'object' || Array.isArray(respuesta)) {
    throw new Error('No se recibio una evaluacion valida.');
  }
  const { filtrosEntrada, ...resultadoBase } = respuesta;
  if (
    !filtrosEntrada || typeof filtrosEntrada !== 'object' || Array.isArray(filtrosEntrada) ||
    Object.keys(filtrosEntrada).length !== CLAVES.length ||
    CLAVES.some(clave => !Object.hasOwn(filtrosEntrada, clave))
  ) throw new Error('La respuesta no contiene los cuatro filtros esperados.');

  const ids = new Set(paquete.evidencias.map(item => item.id));
  for (const clave of CLAVES) {
    const f = filtrosEntrada[clave];
    if (!f || Object.keys(f).length !== 3 ||
      !['estado', 'motivo', 'evidencias'].every(k => Object.hasOwn(f, k)) ||
      !ESTADOS.includes(f.estado) || typeof f.motivo !== 'string' ||
      !f.motivo.trim() || f.motivo.length > 280 ||
      !Array.isArray(f.evidencias) || f.evidencias.length > 8 ||
      f.evidencias.some(id => typeof id !== 'string' || !ids.has(id)) ||
      (['favorable', 'desfavorable'].includes(f.estado) && !f.evidencias.length)
    ) throw new Error('Filtro invalido o referencias no validas en ' + clave + '.');
  }
  return { resultadoBase, filtrosEntrada: structuredClone(filtrosEntrada) };
}

function decidirEntrada({ filtrosEntrada, paquete, contextoEntrada }) {
  const filtros = structuredClone(filtrosEntrada);
  const ajustes = [];

  const pendientes = new Set(
    (paquete.faltantes || []).map(item => item.bloque)
  );

  const metricas = paquete.evidencias.filter(
    item => item.tipo === 'metrica_financiera'
  );

  const tecnicoUtilizable =
    contextoEntrada.lecturaTecnica.utilizable === true;

  const sinMacro = pendientes.has('contexto_macroeconomico');

  if (!metricas.length) {
    filtros.negocio = {
      estado: 'insuficiente',
      motivo:
        'No hay información financiera utilizable para evaluar el negocio.',
      evidencias: []
    };

    ajustes.push('negocio_sin_metricas');
  }

  if (!tecnicoUtilizable) {
    filtros.entrada = {
      estado: 'insuficiente',
      motivo:
        'No hay una lectura técnica suficientemente reciente '
        + 'y sincronizada para evaluar la entrada.',
      evidencias: []
    };

    ajustes.push('lectura_tecnica_no_utilizable');
  }

  if (pendientes.has('composicion_y_riesgo_portafolio')) {
    ajustes.push('riesgo_conjunto_fuera_de_alcance');
  }

  if (sinMacro) {
    ajustes.push('macro_no_bloqueante_por_ausencia');
  }

  const negocioDesfavorable =
    filtros.negocio.estado === 'desfavorable';

  const encajeDesfavorable =
    filtros.encaje.estado === 'desfavorable';

  const nucleoFavorable = ['negocio', 'entrada', 'encaje'].every(
    clave => filtros[clave].estado === 'favorable'
  );

  const entornoAdverso =
    filtros.entorno.estado === 'desfavorable';

  let estado;

  if (!metricas.length || !tecnicoUtilizable) {
    estado = 'no_evaluable';
  } else if (negocioDesfavorable || encajeDesfavorable) {
    estado = 'no_favorable';
  } else if (nucleoFavorable && !entornoAdverso) {
    estado = 'favorable';
  } else {
    estado = 'esperar';
  }

  const titulos = {
    favorable: 'Favorable en esta evaluación',
    esperar: 'Conviene esperar',
    no_favorable: 'No favorable en esta evaluación',
    no_evaluable: 'No evaluable con la información disponible'
  };

  const partes = [];
  const referencias = new Set();

  function incluirFiltro(clave) {
    const filtro = filtros[clave];
    const motivo = filtro.motivo.trim();

    if (motivo && !partes.includes(motivo)) {
      partes.push(motivo);
    }

    for (const id of filtro.evidencias || []) {
      referencias.add(id);
    }
  }

  if (estado === 'no_evaluable') {
    incluirFiltro(!metricas.length ? 'negocio' : 'entrada');

    partes.push(
      'La ausencia de estos datos no demuestra que la empresa '
      + 'sea una mala inversión.'
    );
  } else if (estado === 'no_favorable') {
    incluirFiltro(negocioDesfavorable ? 'negocio' : 'encaje');
  } else if (estado === 'favorable') {
    incluirFiltro('negocio');
    incluirFiltro('entrada');

    if (filtros.entorno.estado === 'mixta') {
      incluirFiltro('entorno');
    } else if (
      sinMacro ||
      filtros.entorno.estado === 'insuficiente'
    ) {
      partes.push(
        'La conclusión es preliminar: el contexto macroeconómico '
        + 'no está completamente evaluado.'
      );
    }
    } else {
    incluirFiltro('negocio');
    incluirFiltro('entrada');

    if (entornoAdverso) {
      incluirFiltro('entorno');
    }

    if (filtros.encaje.estado !== 'favorable') {
      incluirFiltro('encaje');
    }
  }

  return {
    politicaVersion: 'entrada-1.1-redaccion-2',
    estado,
    titulo: titulos[estado],
    texto: partes.join(' '),
    referencias: [...referencias],
    filtros,
    ajustes,
    automatizarCompra: false,
    alcance:
      'Evaluación preliminar de una primera entrada en una acción. '
      + 'No evalúa el riesgo conjunto de una cartera, no asigna capital '
      + 'ni certifica idoneidad o veracidad.'
  };
}

module.exports = { construirEsquemaDecision, INSTRUCCIONES_DECISION, separarYValidarFiltros, decidirEntrada };
