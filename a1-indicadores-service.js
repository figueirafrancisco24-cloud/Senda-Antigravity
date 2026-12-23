'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const CARPETA = path.join(__dirname, 'datos-locales');
const VIGENCIA_MS = 24 * 60 * 60 * 1000;
const PAUSA_ERROR_MS = 15 * 60 * 1000;

const pendientes = new Map();
const errores = new Map();

const DEFINICIONES = [
  { id: 'ema200', funcion: 'EMA', periodo: 200 },
  { id: 'ema50', funcion: 'EMA', periodo: 50 },
  { id: 'ema20', funcion: 'EMA', periodo: 20 },
  { id: 'rsi14', funcion: 'RSI', periodo: 14 }
];

function fechaValida(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;

  const fecha = new Date(valor + 'T00:00:00Z');

  return !Number.isNaN(fecha.getTime())
    && fecha.toISOString().slice(0, 10) === valor;
}

function valorValido(valor, funcion) {
  return Number.isFinite(valor) && (
    funcion === 'RSI'
      ? valor >= 0 && valor <= 100
      : valor > 0
  );
}

async function descargarIndicador(ticker, definicion) {
  const clave = process.env.ALPHAVANTAGE_API_KEY?.trim();

  if (!clave) {
    throw new Error('Falta ALPHAVANTAGE_API_KEY.');
  }

  const url = new URL('https://www.alphavantage.co/query');

  for (const [nombre, valor] of Object.entries({
    function: definicion.funcion,
    symbol: ticker,
    interval: 'daily',
    time_period: definicion.periodo,
    series_type: 'close',
    apikey: clave
  })) {
    url.searchParams.set(nombre, String(valor));
  }

  const controlador = new AbortController();
  const timeout = setTimeout(() => controlador.abort(), 30000);

  try {
    const respuesta = await fetch(url, {
      signal: controlador.signal,
      headers: { Accept: 'application/json' }
    });

    if (!respuesta.ok) {
      throw new Error(`Alpha Vantage respondió HTTP ${respuesta.status}.`);
    }

    const datos = await respuesta.json();

    const campoAviso = ['Note', 'Information', 'Error Message']
  .find(campo => datos?.[campo]);

  if (campoAviso) {
    let detalle = String(datos[campoAviso]);

    for (const nombre of [
      'ALPHAVANTAGE_API_KEY',
      'FINNHUB_API_KEY',
      'GEMINI_API_KEY',
      'DATABASE_URL',
      'JWT_SECRET'
    ]) {
      const secreto = process.env[nombre];

      if (secreto) {
        detalle = detalle.split(secreto).join('[SECRETO_OCULTO]');
      }
    }

    detalle = detalle
      .replace(
        /(?:https?|postgres|postgresql):\/\/\S+/gi,
        '[URL_OCULTA]'
      )
      .replace(
        /((?:api[_ -]?key|token|secret)\s*[:=]\s*)[^\s,;]+/gi,
        '$1[SECRETO_OCULTO]'
      )
      .replace(/[\r\n\t]+/g, ' ')
      .slice(0, 450);

    console.warn('[A1 aviso técnico]', JSON.stringify({
      ticker,
      indicador: definicion.id,
      campo: campoAviso,
      detalle
    }));

    throw new Error(
      `Alpha Vantage devolvió ${campoAviso} al consultar `
      + `${definicion.id}. Revisa el diagnóstico del servidor.`
    );
  }

    const originales = datos[
      `Technical Analysis: ${definicion.funcion}`
    ];

    if (
      !originales ||
      typeof originales !== 'object' ||
      Array.isArray(originales)
    ) {
      throw new Error(`No se recibió ${definicion.id}.`);
    }

    const serie = {};

    for (const [fecha, fila] of Object.entries(originales)) {
      const original = fila?.[definicion.funcion];

      if (
        !fechaValida(fecha) ||
        original === null ||
        original === undefined ||
        String(original).trim() === ''
      ) continue;

      const valor = Number(original);

      if (valorValido(valor, definicion.funcion)) {
        serie[fecha] = valor;
      }
    }

    if (!Object.keys(serie).length) {
      throw new Error(`No hay observaciones válidas de ${definicion.id}.`);
    }

    return serie;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al consultar indicadores.');
    }

    if (error instanceof TypeError) {
      throw new Error('No se pudo conectar con el proveedor de indicadores.');
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function sincronizar(ticker, series, hoy = new Date()) {
  const fechaActual = hoy.toISOString().slice(0, 10);

  // Política conservadora: no utilizar observaciones del día actual.
  const comunes = Object.keys(series.ema200)
    .filter(fecha =>
      fecha < fechaActual &&
      DEFINICIONES.every(definicion =>
        Object.hasOwn(series[definicion.id], fecha)
      )
    )
    .sort();

  const fecha = comunes[comunes.length - 1];

  if (!fecha) {
    throw new Error('No hay una fecha común válida entre los indicadores.');
  }

  const indicadores = {};

  for (const definicion of DEFINICIONES) {
    indicadores[definicion.id] = {
      valor: series[definicion.id][fecha],
      fecha,
      intervalo: 'daily',
      serieSolicitada: 'close',
      periodo: definicion.periodo,
      fuente: 'Alpha Vantage',
      calculadoPor: 'Proveedor'
    };
  }

  return {
    ticker,
    fechaAnalisis: fecha,
    consultadoEn: hoy.toISOString(),
    indicadores,
    criterio:
      'Última fecha común anterior al día actual; '
      + 'no se utiliza la sesión actual.',
    limitaciones: [
      'La fecha del análisis puede ser anterior a la cotización visible.',
      'No se confirma aquí la compatibilidad de ajustes con otras fuentes.',
      'No comparar directamente con una cotización de otra fecha '
        + 'para determinar distancias de entrada.'
    ]
  };
}

function cacheValida(datos, ticker) {
  if (
    datos?.ticker !== ticker ||
    !fechaValida(datos.fechaAnalisis || '')
  ) return false;

  const edad = Date.now() - Date.parse(datos.consultadoEn);

  if (!Number.isFinite(edad) || edad < 0 || edad >= VIGENCIA_MS) {
    return false;
  }

  return DEFINICIONES.every(definicion => {
    const item = datos.indicadores?.[definicion.id];

    return item?.fecha === datos.fechaAnalisis
      && item.intervalo === 'daily'
      && valorValido(item.valor, definicion.funcion);
  });
}

function calcularEmaSerie(cierres, periodo) {
  if (cierres.length < periodo) return null;
  let sma = 0;
  for (let i = 0; i < periodo; i++) sma += cierres[i];
  let ema = sma / periodo;
  const k = 2 / (periodo + 1);
  for (let i = periodo; i < cierres.length; i++) {
    ema = cierres[i] * k + ema * (1 - k);
  }
  return Math.round(ema * 10000) / 10000;
}

function calcularRsiWilder(cierres, periodo = 14) {
  if (cierres.length <= periodo) return null;
  let ganancias = 0;
  let perdidas = 0;
  for (let i = 1; i <= periodo; i++) {
    const diff = cierres[i] - cierres[i - 1];
    if (diff > 0) ganancias += diff;
    else perdidas += -diff;
  }
  let avgGain = ganancias / periodo;
  let avgLoss = perdidas / periodo;
  for (let i = periodo + 1; i < cierres.length; i++) {
    const diff = cierres[i] - cierres[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (periodo - 1) + g) / periodo;
    avgLoss = (avgLoss * (periodo - 1) + l) / periodo;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Math.round((100 - 100 / (1 + rs)) * 10000) / 10000;
}

async function descargarIndicadoresYahoo(ticker, hoy = new Date()) {
  const fechaActual = hoy.toISOString().slice(0, 10);
  const simYahoo = ticker.replace(/\./g, '-');
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/'
    + encodeURIComponent(simYahoo)
    + '?interval=1d&range=2y&includePrePost=false';
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 12000);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json'
      }
    });
    if (!resp.ok) throw new Error(`Yahoo Finance respondió HTTP ${resp.status}.`);
    const json = await resp.json();
    const res = json?.chart?.result?.[0];
    const ts = Array.isArray(res?.timestamp) ? res.timestamp : [];
    const closes = res?.indicators?.quote?.[0]?.close || [];
    const barras = [];
    for (let i = 0; i < ts.length; i++) {
      const c = Number(closes[i]);
      if (!Number.isFinite(c) || c <= 0) continue;
      const d = new Date(ts[i] * 1000).toISOString().slice(0, 10);
      if (d < fechaActual) barras.push({ d, c });
    }
    if (barras.length < 201) {
      throw new Error('Histórico diario insuficiente para calcular EMA 200 y RSI 14.');
    }
    const cierres = barras.map(b => b.c);
    const fecha = barras[barras.length - 1].d;
    const valores = {
      ema200: calcularEmaSerie(cierres, 200),
      ema50: calcularEmaSerie(cierres, 50),
      ema20: calcularEmaSerie(cierres, 20),
      rsi14: calcularRsiWilder(cierres, 14)
    };
    const indicadores = {};
    for (const def of DEFINICIONES) {
      const v = valores[def.id];
      if (!valorValido(v, def.funcion)) {
        throw new Error(`No se pudo calcular ${def.id}.`);
      }
      indicadores[def.id] = {
        valor: v,
        fecha,
        intervalo: 'daily',
        serieSolicitada: 'close',
        periodo: def.periodo,
        fuente: 'Yahoo Finance (cálculo diario sincronizado)',
        calculadoPor: 'Servidor'
      };
    }
    return {
      ticker,
      fechaAnalisis: fecha,
      consultadoEn: hoy.toISOString(),
      indicadores,
      criterio:
        'Última fecha de cierre diario anterior al día actual; '
        + 'no se utiliza la sesión en curso.',
      limitaciones: [
        'La fecha del análisis puede ser anterior a la cotización visible.',
        'No se confirma aquí la compatibilidad de ajustes con otras fuentes.',
        'No comparar directamente con una cotización de otra fecha '
          + 'para determinar distancias de entrada.'
      ]
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function cargar(ticker) {
  const archivo = path.join(
    CARPETA,
    `${ticker}-indicadores.json`
  );

  try {
    const local = JSON.parse(await fs.readFile(archivo, 'utf8'));

    if (cacheValida(local, ticker)) {
      return { ...local, desdeCache: true };
    }
  } catch {
    // Una copia ausente o inválida no se utilizará para el análisis.
  }

  const fallo = errores.get(ticker);

  if (fallo && Date.now() - fallo < PAUSA_ERROR_MS) {
    throw new Error(
      'La consulta de indicadores falló recientemente. '
      + 'Espera unos minutos antes de repetirla.'
    );
  }

  try {
    let resultado;
    try {
      resultado = await descargarIndicadoresYahoo(ticker);
    } catch (errYahoo) {
      console.warn(`[A1 indicadores ${ticker}] Respaldo Alpha Vantage:`, errYahoo.message);
      const series = {};

      for (let i = 0; i < DEFINICIONES.length; i++) {
        const definicion = DEFINICIONES[i];

        series[definicion.id] = await descargarIndicador(
          ticker,
          definicion
        );

        if (i < DEFINICIONES.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 15000));
        }
      }

      resultado = sincronizar(ticker, series);
    }

    await fs.mkdir(CARPETA, { recursive: true });

    const temporal = archivo + '.tmp';

    await fs.writeFile(
      temporal,
      JSON.stringify(resultado, null, 2),
      'utf8'
    );

    await fs.rename(temporal, archivo);

    errores.delete(ticker);

    return { ...resultado, desdeCache: false };
  } catch (error) {
    if (errores.size >= 200) {
      errores.delete(errores.keys().next().value);
    }

    errores.set(ticker, Date.now());
    throw error;
  }
}

async function obtenerIndicadoresSincronizados(valor) {
  const ticker = String(valor || '').trim().toUpperCase();

  if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) {
    throw new Error('Ticker inválido.');
  }

  if (!pendientes.has(ticker)) {
    const tarea = cargar(ticker).finally(() => {
      pendientes.delete(ticker);
    });

    pendientes.set(ticker, tarea);
  }

  return pendientes.get(ticker);
}

module.exports = {
  obtenerIndicadoresSincronizados,
  sincronizar
};