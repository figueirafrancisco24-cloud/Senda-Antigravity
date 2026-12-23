'use strict';

const {
  obtenerEmpresa,
  obtenerCotizacion,
  obtenerMetricas,
  obtenerNoticiasEmpresa
} = require('./finnhub-client');

const {
  registrarAnalisisA1
} = require('./a1-analisis-api');

const {
  prepararAnalisis
} = require('./a1-preparacion-ia');

const {
  normalizarFundamentales
} = require('./a1-fundamentales');

const {
  construirPaquete
} = require('./a1-evidencias');

const {
  obtenerIndicadoresSincronizados
} = require('./a1-indicadores-service');

function registrarEvidenciasA1(router, pool) {
  const cache = new Map();
  const pendientes = new Map();

  const CACHE_MS = 5 * 60 * 1000;
  const MAX_CACHE = 100;

  async function construirBase(ticker) {
        const empresa = await obtenerEmpresa(ticker);
        const cotizacion = await obtenerCotizacion(ticker);

        const [
        resultadoMetricas,
        resultadoNoticias,
        resultadoTecnico
        ] = await Promise.allSettled([
        obtenerMetricas(ticker),
        obtenerNoticiasEmpresa(ticker),
        obtenerIndicadoresSincronizados(ticker)
        ]);

        for (const [bloque, resultado] of [
            ['metricas', resultadoMetricas],
            ['noticias', resultadoNoticias],
            ['tecnico', resultadoTecnico]
            ]) {
            let motivo = null;

            if (resultado.status === 'rejected') {
                motivo = String(
                resultado.reason?.message || 'Error sin descripción.'
                );

                for (const nombre of [
                'FINNHUB_API_KEY',
                'ALPHAVANTAGE_API_KEY',
                'GEMINI_API_KEY',
                'DATABASE_URL'
                ]) {
                const secreto = process.env[nombre];

                if (secreto) {
                    motivo = motivo.split(secreto).join('[SECRETO_OCULTO]');
                }
                }

                motivo = motivo
                .replace(/https?:\/\/\S+/g, '[URL_OCULTA]')
                .slice(0, 500);
            }

            console.info('[A1 proveedor]', JSON.stringify({
                ticker,
                bloque,
                estado: resultado.status,
                motivo
            }));
            }

        const metricas = resultadoMetricas.status === 'fulfilled'
        ? resultadoMetricas.value
        : null;

        const noticias = resultadoNoticias.status === 'fulfilled'
        ? resultadoNoticias.value
        : null;

        const tecnico = resultadoTecnico.status === 'fulfilled'
        ? resultadoTecnico.value
        : null;

        console.info('[A1 cobertura recibida]', JSON.stringify({
        ticker,
        cantidadMetricas: metricas?.metricas
            ? Object.keys(metricas.metricas).length
            : 0,
        fechaTecnica: tecnico?.fechaAnalisis || null,
        indicadores: Object.keys(tecnico?.indicadores || {})
        }));

        const ficha = {
        empresa,
        cotizacion,
        fundamentales: normalizarFundamentales(
            metricas?.metricas,
            {
            moneda: empresa.moneda,
            consultadoEn: metricas?.consultadoEn
            }
        )
        };

        return construirPaquete({
        ficha,
        noticias,
        tecnico,
        errorNoticias: resultadoNoticias.status === 'rejected',
        errorTecnico: resultadoTecnico.status === 'rejected'
        });
    }

    async function obtenerBase(ticker) {
        const anterior = cache.get(ticker);

        if (
            anterior &&
            Date.now() - anterior.fecha < CACHE_MS
        ) {
            return {
            paquete: anterior.paquete,
            reutilizado: true
            };
        }

        if (!pendientes.has(ticker)) {
            const tarea = Promise.resolve()
            .then(() => construirBase(ticker))
            .then(paquete => {
                const paqueteIncompleto = paquete.faltantes.some(
                item => [
                    'fundamentales',
                    'lectura_tecnica_sincronizada'
                ].includes(item.bloque)
                );

                if (!paqueteIncompleto) {
                if (
                    cache.size >= MAX_CACHE &&
                    !cache.has(ticker)
                ) {
                    cache.delete(cache.keys().next().value);
                }

                cache.set(ticker, {
                    fecha: Date.now(),
                    paquete
                });
                }

                return paquete;
            })
            .finally(() => pendientes.delete(ticker));

            pendientes.set(ticker, tarea);
        }

        return {
            paquete: await pendientes.get(ticker),
            reutilizado: false
        };
    }

  router.get(
    '/portafolios/:id/evidencias/:ticker',
    async (req, res) => {
      const idTexto = req.params.id;
      const ticker = String(req.params.ticker || '')
        .trim()
        .toUpperCase();

      const id = Number(idTexto);

      if (
        !/^[1-9]\d*$/.test(idTexto) ||
        !Number.isSafeInteger(id) ||
        id > 2147483647 ||
        !/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)
      ) {
        return res.status(400).json({
          error: 'Revisa el portafolio y el ticker.'
        });
      }

      try {
        const consulta = await pool.query(
          `SELECT id, motivo, periodo, riesgo_por_accion, modo
           FROM portafolios
           WHERE id = $1 AND usuario_id = $2`,
          [id, req.user.id]
        );

        const portafolio = consulta.rows[0];

        if (!portafolio) {
          return res.status(404).json({
            error: 'Portafolio no encontrado.'
          });
        }

        if (portafolio.modo !== 'A1') {
          return res.status(409).json({
            error: 'El portafolio no está en modo A1.'
          });
        }

        if (
          typeof portafolio.motivo !== 'string' ||
          portafolio.motivo.trim().length < 5 ||
          !['3-5', '5-7', '7-10'].includes(portafolio.periodo) ||
          ![15, 20, 25].includes(portafolio.riesgo_por_accion)
        ) {
          return res.status(422).json({
            error:
              'El perfil guardado está incompleto o contiene '
              + 'valores no admitidos.'
          });
        }

        if (!process.env.FINNHUB_API_KEY?.trim()) {
          return res.status(503).json({
            error: 'El servicio de datos no está configurado.'
          });
        }

        const base = await obtenerBase(ticker);

        // La caché contiene solo datos de mercado.
        // Cada solicitud recibe una copia antes de añadir el perfil.
        const paquete = structuredClone(base.paquete);

        paquete.contextoPortafolio = {
          portafolioId: portafolio.id,
          origen: 'postgresql',
          perfilObjetivo: 'moderado',
          proposito: portafolio.motivo.trim(),
          horizonte: portafolio.periodo,
          toleranciaPorAccion: portafolio.riesgo_por_accion,
          unidadTolerancia: 'porcentaje',
          baseTolerancia: 'precio_de_entrada_por_accion',
          evaluacionDeIdoneidadCompleta: false,
          leidoEn: new Date().toISOString()
        };

        paquete.faltantes = paquete.faltantes.filter(
          item => item.bloque !== 'perfil_usuario'
        );

        paquete.controles = {
          ...paquete.controles,
          perfilFormularioIncluido: true,
          comparacionNumericaPrecioMediasCertificada: false,
          afirmarCruceActualPermitido: false,
          permitirVeredictoFinal: false,
          permitirAsignacionCapital: false,
          enviadoAProveedorIA: false
        };

        paquete.advertencias.push(
          'El perfil del formulario está incluido; '
          + 'no equivale a una evaluación completa de idoneidad.',
          'La tolerancia expresa un descenso desde un precio de entrada; '
          + 'no garantiza una pérdida máxima.',
          'No se ha incorporado todavía un precio de entrada hipotético '
          + 'ni su nivel de referencia de tolerancia.'
        );

        const preparacionIA = prepararAnalisis(paquete);

        res.json({
        ...paquete,
        preparacionIA,
        datosMercadoDesdeCache: base.reutilizado
        });
         } catch {
        console.error(
          `[A1 evidencias ${ticker}] No se pudo construir el paquete.`
        );

        res.status(502).json({
          error:
            'No se pudo construir el paquete de evidencias. '
            + 'Comprueba la conexión a la base y la disponibilidad '
            + 'de los proveedores.'
        });
      }
    }
  );
    registrarAnalisisA1(router, pool, obtenerBase);
    require('./rebalanceo-salud-api').registrarSaludRebalanceo(router, pool, obtenerBase);
    require('./rebalanceo-comparativa-api').registrarComparativa(router, pool, obtenerBase);
}

module.exports = { registrarEvidenciasA1 };