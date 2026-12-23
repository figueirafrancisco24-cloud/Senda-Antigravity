'use strict';

const UA_SIM = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const FUENTE_YAHOO_MENSUAL = 'Yahoo Finance (cierres mensuales)';

function errorDatos(mensaje) {
  const error = new Error(mensaje);
  error.status = 422;
  error.codigo = 'HISTORICO_INSUFICIENTE_O_INVALIDO';
  return error;
}

async function sincronizarMensualYahoo(pool, ticker, mesActual) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const simYahoo = ticker.replace(/\./g, '-');
    const url = 'https://query1.finance.yahoo.com/v8/finance/chart/'
      + encodeURIComponent(simYahoo)
      + '?interval=1mo&range=5y&includePrePost=false';
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA_SIM, Accept: 'application/json' }
    });
    if (!resp.ok) return false;
    const json = await resp.json();
    const res = json?.chart?.result?.[0];
    const ts = Array.isArray(res?.timestamp) ? res.timestamp : [];
    const closes = res?.indicators?.quote?.[0]?.close || [];
    if (!ts.length || !closes.length) return false;

    const ymCorte = mesActual.slice(0, 7);
    const porMes = new Map();
    for (let i = 0; i < ts.length; i++) {
      const precio = Number(closes[i]);
      if (!Number.isFinite(precio) || precio <= 0) continue;
      const fecha = new Date(ts[i] * 1000).toISOString().slice(0, 10);
      const ym = fecha.slice(0, 7);
      if (ym >= ymCorte) continue;
      porMes.set(ym, {
        ticker,
        fecha,
        mes: ym + '-01',
        precio_cierre: Math.round(precio * 1e6) / 1e6
      });
    }

    const items = [...porMes.values()].sort((a, b) => a.mes.localeCompare(b.mes));
    if (items.length < 13) return false;

    await pool.query(
      `INSERT INTO public.simulacion_precios_mensuales
         (ticker, fecha, mes, precio_cierre, moneda, fuente, ajuste, validado)
       SELECT
         x.ticker,
         x.fecha::date,
         x.mes::date,
         x.precio_cierre::numeric,
         'USD',
         $2,
         'splits',
         TRUE
       FROM jsonb_to_recordset($1::jsonb) AS x(
         ticker text,
         fecha text,
         mes text,
         precio_cierre numeric
       )
       ON CONFLICT (ticker, mes) DO UPDATE SET
         fecha = EXCLUDED.fecha,
         precio_cierre = EXCLUDED.precio_cierre,
         moneda = EXCLUDED.moneda,
         fuente = EXCLUDED.fuente,
         ajuste = EXCLUDED.ajuste,
         validado = TRUE,
         importado_en = NOW()`,
      [JSON.stringify(items), FUENTE_YAHOO_MENSUAL]
    );
    return true;
  } catch (err) {
    console.warn(`[A1 simulación ${ticker}] No se pudo sincronizar Yahoo mensual:`, err.message);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function consultarFilasSimulacion(pool, ticker, mesActual, cantidad) {
  const consulta = await pool.query(`
    SELECT
      fecha::TEXT AS fecha,
      mes::TEXT AS mes,
      precio_cierre::TEXT AS precio,
      moneda,
      fuente,
      ajuste
    FROM public.simulacion_precios_mensuales
    WHERE ticker = $1
      AND validado = TRUE
      AND moneda = 'USD'
      AND mes < $2::DATE
    ORDER BY mes DESC
    LIMIT $3
  `, [ticker, mesActual, cantidad]);

  return consulta.rows.reverse();
}

function tieneHuecosOFuentesMixtas(filas, cantidad, mesActual) {
  if (filas.length !== cantidad) return true;
  const ajustes = new Set(filas.map(f => f.ajuste));
  const fuentes = new Set(filas.map(f => f.fuente));
  if (ajustes.size !== 1 || fuentes.size !== 1) return true;

  // Verificar que el último mes almacenado sea el mes anterior al mesActual
  const [yAct, mAct] = mesActual.slice(0, 7).split('-').map(Number);
  const idxEsperadoFinal = (yAct * 12 + mAct - 1) - 1;
  const [yUlt, mUlt] = filas[filas.length - 1].mes.slice(0, 7).split('-').map(Number);
  if ((yUlt * 12 + mUlt - 1) < idxEsperadoFinal) return true;

  let prev = null;
  for (const f of filas) {
    const [y, m] = f.mes.slice(0, 7).split('-').map(Number);
    const idx = y * 12 + m - 1;
    if (prev !== null && idx !== prev + 1) return true;
    prev = idx;
  }
  return false;
}

async function simularDesdeBD({
  pool,
  ticker,
  montoCentavos,
  anios,
  hoy = new Date()
}) {
  if (
    !/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker) ||
    ![1, 2, 3].includes(anios) ||
    !Number.isSafeInteger(montoCentavos) ||
    montoCentavos <= 0 ||
    montoCentavos > 10000000000
  ) {
    const error = new Error('Parámetros de simulación inválidos.');
    error.status = 400;
    throw error;
  }

  const mesActual = hoy.toISOString().slice(0, 7) + '-01';
  const cantidad = anios * 12 + 1;

  let filas = await consultarFilasSimulacion(pool, ticker, mesActual, cantidad);
  let historicoReutilizado = true;

  if (tieneHuecosOFuentesMixtas(filas, cantidad, mesActual)) {
    const sincronizado = await sincronizarMensualYahoo(pool, ticker, mesActual);
    if (sincronizado) {
      historicoReutilizado = false;
      filas = await consultarFilasSimulacion(pool, ticker, mesActual, cantidad);
    }
  }

  if (filas.length !== cantidad) {
    throw errorDatos(
      `Se requieren ${cantidad} cierres mensuales validados `
      + `para simular ${anios} año(s). Disponibles: ${filas.length}.`
    );
  }

  const ajustes = new Set(filas.map(fila => fila.ajuste));
  const fuentes = new Set(filas.map(fila => fila.fuente));

  if (
    ajustes.size !== 1 ||
    !['splits', 'splits_y_dividendos'].includes(filas[0].ajuste)
  ) {
    throw errorDatos(
      'La serie debe tener un ajuste homogéneo y confirmado '
      + 'por splits, o por splits y dividendos.'
    );
  }

  if (fuentes.size !== 1) {
    throw errorDatos(
      'La serie mezcla fuentes. Debe normalizarse antes de simular.'
    );
  }

  let anterior = null;

  const barras = filas.map(fila => {
    const [anio, mes] = fila.mes.slice(0, 7).split('-').map(Number);
    const indice = anio * 12 + mes - 1;
    const precio = Number(fila.precio);

    if (anterior !== null && indice !== anterior + 1) {
      throw errorDatos(
        `Hay meses faltantes o duplicados cerca de ${fila.fecha}.`
      );
    }

    if (!Number.isFinite(precio) || precio <= 0) {
      throw errorDatos(`Precio inválido en ${fila.fecha}.`);
    }

    anterior = indice;

    return {
      fecha: fila.fecha,
      cierreAjustado: precio
    };
  });

  const capitalInicial = montoCentavos / 100;
  const precioInicial = barras[0].cierreAjustado;

  const puntos = barras.map(barra => {
    const factor = barra.cierreAjustado / precioInicial;

    return {
      fecha: barra.fecha,
      cierreAjustado: barra.cierreAjustado,
      valor: capitalInicial * factor,
      rendimientoPorcentual: (factor - 1) * 100
    };
  });

  const final = puntos[puntos.length - 1];

  if (!puntos.every(punto =>
    Number.isFinite(punto.valor) &&
    Number.isFinite(punto.rendimientoPorcentual)
  )) {
    throw errorDatos('El cálculo produjo valores fuera de rango.');
  }

  const ajuste = filas[0].ajuste;

  return {
    ticker,
    fuente: 'PostgreSQL local',
    fuenteDatos: filas[0].fuente,
    ajuste,
    moneda: 'USD',
    generadoEn: hoy.toISOString(),
    anios,
    desde: puntos[0].fecha,
    hasta: final.fecha,
    capitalInicial,
    valorFinal: final.valor,
    ganancia: final.valor - capitalInicial,
    rendimientoPorcentual: final.rendimientoPorcentual,
    puntos,
    historicoReutilizado,
    historicoDescargadoEn: hoy.toISOString(),
    actualizacionFallida: false,
    advertenciaHistorico:
      `La simulación finaliza el ${final.fecha}; no es una cotización actual.`,
    permitirAsignacionCapital: false,
    representaCompraReal: false,
    metodologia:
      'Capital inicial multiplicado por la razón entre el precio '
      + 'ajustado de cada mes y el precio ajustado inicial.',
    limitaciones: [
      'Escenario retrospectivo, no predicción.',
      'Se permiten fracciones de acciones.',
      'Se excluye el mes actual incompleto.',
      'No se muestran movimientos intramensuales.',
      'No se descuentan comisiones ni impuestos.',
      ajuste === 'splits'
        ? 'Rendimiento del precio ajustado por splits; excluye dividendos.'
        : 'Se utiliza la serie ajustada por splits y dividendos del proveedor.',
      'No representa una recomendación ni una compra real.'
    ]
  };
}

module.exports = { simularDesdeBD };
