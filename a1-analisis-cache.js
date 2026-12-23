'use strict';

const crypto = require('crypto');

const VERSION_CACHE = 'a1-diario-v1';

function diaCaracas() {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());

  const valores = Object.fromEntries(
    partes.map(parte => [parte.type, parte.value])
  );

  return `${valores.year}-${valores.month}-${valores.day}`;
}

async function obtenerAnalisisDiario({
  pool,
  usuarioId,
  portafolio,
  ticker,
  incluirProposito,
  generar
}) {
  const fechaLocal = diaCaracas();

  const claveApiHash = crypto
    .createHash('sha256')
    .update((process.env.GEMINI_API_KEY || '').replace(/\s+/g, ''))
    .digest('hex')
    .slice(0, 10);

  const contexto = JSON.stringify({
    version: VERSION_CACHE,
    usuarioId,
    portafolioId: portafolio.id,
    ticker,
    fechaLocal,
    modelo: process.env.GEMINI_MODEL?.trim() || '',
    llaveRef: claveApiHash,
    incluirProposito,
    motivo: incluirProposito ? portafolio.motivo.trim() : null,
    periodo: portafolio.periodo,
    riesgo: portafolio.riesgo_por_accion
  });

  const clave = crypto
    .createHash('sha256')
    .update(contexto)
    .digest('hex');

  const parametros = [clave, portafolio.id];

  const buscar = async conexion => {
    const resultado = await conexion.query(
      `SELECT analisis
         FROM a1_analisis_diarios
        WHERE clave = $1
          AND portafolio_id = $2`,
      parametros
    );

    return resultado.rows[0] || null;
  };

  const previa = await buscar(pool);

  if (previa) {
    return {
      analisis: previa.analisis,
      reutilizado: true,
      fechaLocal
    };
  }

  const conexion = await pool.connect();
  const bloqueo = [
    parseInt(clave.slice(0, 8), 16) | 0,
    parseInt(clave.slice(8, 16), 16) | 0
  ];

  let bloqueado = false;
  let descartarConexion = false;

  try {
    const resultado = await conexion.query(
      'SELECT pg_try_advisory_lock($1::int, $2::int) AS obtenido',
      bloqueo
    );

    bloqueado = resultado.rows[0].obtenido;

    if (!bloqueado) {
      throw new Error(
        'Este análisis ya está en curso. Espera antes de abrirlo nuevamente.'
      );
    }

    const existente = await buscar(conexion);

    if (existente) {
      return {
        analisis: existente.analisis,
        reutilizado: true,
        fechaLocal
      };
    }

    const analisis = await generar();

    if (
      !analisis ||
      analisis.ticker !== ticker ||
      analisis.auditoria?.aprobado !== true
    ) {
      throw new Error(
        'El análisis no es válido para guardarlo en la caché.'
      );
    }

    await conexion.query(
      `INSERT INTO a1_analisis_diarios
         (clave, portafolio_id, ticker, fecha_local, analisis)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        clave,
        portafolio.id,
        ticker,
        fechaLocal,
        JSON.stringify(analisis)
      ]
    );

    return {
      analisis,
      reutilizado: false,
      fechaLocal
    };
  } finally {
    if (bloqueado) {
      try {
        await conexion.query(
          'SELECT pg_advisory_unlock($1::int, $2::int)',
          bloqueo
        );
      } catch (_) {
        descartarConexion = true;
      }
    }

    conexion.release(descartarConexion);
  }
}

module.exports = {
  diaCaracas,
  obtenerAnalisisDiario
};