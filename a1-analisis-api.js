'use strict';

const rateLimit = require('express-rate-limit');
const {
  diaCaracas,
  obtenerAnalisisDiario
} = require('./a1-analisis-cache');

const {
  analizarConGemini
} = require('./a1-gemini-service');

function registrarAnalisisA1(router, pool, obtenerBase) {
  const solicitudes = new Map();
  const usuariosOcupados = new Set();

  const VIGENCIA_MS = 15 * 60 * 1000;
  const MAX_SOLICITUDES = 100;

  const limite = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    keyGenerator: req => String(req.user.id),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Se alcanzó el límite local de solicitudes de análisis.'
    }
  });

  router.post(
    '/portafolios/:id/analisis/:ticker',
    limite,
    async (req, res) => {
      const id = Number(req.params.id);
      const ticker = String(req.params.ticker || '')
        .trim()
        .toUpperCase();

      const {
        solicitudId,
        consentimientoIA,
        incluirProposito
      } = req.body || {};

      if (
        !/^[1-9]\d*$/.test(req.params.id) ||
        !Number.isSafeInteger(id) ||
        id > 2147483647 ||
        !/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker) ||
        typeof solicitudId !== 'string' ||
        !/^[a-f0-9-]{36}$/i.test(solicitudId) ||
        consentimientoIA !== true ||
        typeof incluirProposito !== 'boolean'
      ) {
        return res.status(400).json({
          error: 'La solicitud o su autorización no son válidas.'
        });
      }

      const origen = req.get('origin');

      if (
        !origen ||
        origen !== `${req.protocol}://${req.get('host')}`
      ) {
        return res.status(403).json({
          error: 'Origen de solicitud no permitido.'
        });
      }

      if (
        !process.env.GEMINI_API_KEY?.trim() ||
        !process.env.GEMINI_MODEL?.trim()
      ) {
        return res.status(503).json({
          error: 'Gemini no está configurado en el servidor.'
        });
      }

      let portafolio;

      try {
        const consulta = await pool.query(
          `SELECT id, motivo, periodo, riesgo_por_accion, modo
           FROM portafolios
           WHERE id = $1 AND usuario_id = $2`,
          [id, req.user.id]
        );

        portafolio = consulta.rows[0];
      } catch {
        return res.status(500).json({
          error: 'No se pudo consultar el perfil guardado.'
        });
      }

      if (!portafolio) {
        return res.status(404).json({
          error: 'Portafolio no encontrado.'
        });
      }

      if (
        portafolio.modo !== 'A1' ||
        typeof portafolio.motivo !== 'string' ||
        portafolio.motivo.trim().length < 5 ||
        portafolio.motivo.length > 500 ||
        !['3-5', '5-7', '7-10'].includes(portafolio.periodo) ||
        ![15, 20, 25].includes(portafolio.riesgo_por_accion)
      ) {
        return res.status(422).json({
          error: 'El perfil guardado no es válido para el análisis A1.'
        });
      }

      const ahora = Date.now();

      for (const [clave, item] of solicitudes) {
        if (
          item.estado !== 'procesando' &&
          ahora - item.fecha > VIGENCIA_MS
        ) {
          solicitudes.delete(clave);
        }
      }

      const claveSolicitud = `${req.user.id}:${solicitudId}`;
      const firma = JSON.stringify({
        id,
        ticker,
        fechaLocal: diaCaracas(),
        incluirProposito,
        motivo: portafolio.motivo,
        periodo: portafolio.periodo,
        riesgo: portafolio.riesgo_por_accion
      });

      const anterior = solicitudes.get(claveSolicitud);

      if (anterior) {
        if (anterior.firma !== firma) {
          return res.status(409).json({
            error: 'La solicitud ya corresponde a otro contexto.'
          });
        }

        if (anterior.estado === 'procesando') {
          return res.status(409).json({
            error: 'Ese análisis sigue en curso. No generes otra solicitud.'
          });
        }

        if (anterior.estado === 'error') {
          return res.status(502).json({
            error: anterior.error
          });
        }

        return res.json({
          ...anterior.resultado,
          respuestaReutilizada: true
        });
      }

      if (usuariosOcupados.has(req.user.id)) {
        return res.status(409).json({
          error: 'Tu cuenta ya tiene un análisis en curso.'
        });
      }

      if (solicitudes.size >= MAX_SOLICITUDES) {
        return res.status(503).json({
          error: 'El almacenamiento temporal está ocupado. Inténtalo después.'
        });
      }

      const registro = {
        firma,
        fecha: ahora,
        estado: 'procesando'
      };

      solicitudes.set(claveSolicitud, registro);
      usuariosOcupados.add(req.user.id);

      let etapa = 'cache';

      try {
        const resultadoDiario = await obtenerAnalisisDiario({
          pool,
          usuarioId: req.user.id,
          portafolio,
          ticker,
          incluirProposito,

          generar: async () => {
            etapa = 'evidencias';

            const base = await obtenerBase(ticker);
            const paquete = structuredClone(base.paquete);

            paquete.contextoPortafolio = {
              portafolioId: portafolio.id,
              origen: 'postgresql',
              perfilObjetivo: 'moderado',
              proposito: portafolio.motivo.trim(),
              horizonte: portafolio.periodo,
              toleranciaPorAccion: portafolio.riesgo_por_accion,
              unidadTolerancia: 'porcentaje',
              evaluacionDeIdoneidadCompleta: false
            };

            paquete.faltantes = paquete.faltantes.filter(
              item => item.bloque !== 'perfil_usuario'
            );

            etapa = 'gemini';

            const analisis = await analizarConGemini({
              paquete,
              consentimientoIA,
              incluirProposito
            });

            etapa = 'cache';

            return analisis;
          }
        });

        const salida = {
          portafolioId: id,
          solicitudId,
          analisis: resultadoDiario.analisis,
          guardadoEnPostgreSQL: true,
          respuestaReutilizada: resultadoDiario.reutilizado,
          fechaAnalisisLocal: resultadoDiario.fechaLocal
        };

        registro.estado = 'completado';
        registro.fecha = Date.now();
        registro.resultado = salida;

        res.json(salida);
      } catch (error) {
        let mensaje = etapa === 'cache'
        ? 'No se pudo completar el acceso al análisis guardado. '
          + 'Puede haber otra consulta en curso. Espera antes de repetir.'
        : etapa === 'evidencias'
          ? 'No se pudo preparar el paquete de evidencias.'
          : 'No se obtuvo un análisis válido.';
        if (etapa === 'gemini' && typeof error.message === 'string') {
          const clave = process.env.GEMINI_API_KEY || '';

          mensaje = error.message;

          if (clave) {
            mensaje = mensaje.split(clave).join('[CLAVE_OCULTA]');
          }

          mensaje = mensaje.slice(0, 700);
        }

        registro.estado = 'error';
        registro.fecha = Date.now();
        registro.error = mensaje;

        console.error(`[A1 análisis ${ticker}] Etapa: ${etapa}.`);

        res.status(502).json({
          error: mensaje
        });
      } finally {
        usuariosOcupados.delete(req.user.id);
      }
    }
  );
}

module.exports = { registrarAnalisisA1 };