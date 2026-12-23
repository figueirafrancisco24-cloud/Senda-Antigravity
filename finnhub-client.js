'use strict';

const BASE_URL = 'https://finnhub.io/api/v1';
const TIMEOUT_MS = 15000;

async function consultar(ruta, parametros = {}) {
  const key = process.env.FINNHUB_API_KEY?.trim();

  if (!key) {
    throw new Error('Falta FINNHUB_API_KEY en la configuración.');
  }

  const url = new URL(BASE_URL + ruta);

  for (const [nombre, valor] of Object.entries(parametros)) {
    url.searchParams.set(nombre, String(valor));
  }

  const controlador = new AbortController();
  const timeout = setTimeout(
    () => controlador.abort(),
    TIMEOUT_MS
  );

  try {
    const respuesta = await fetch(url, {
      headers: {
        'X-Finnhub-Token': key,
        Accept: 'application/json'
      },
      signal: controlador.signal
    });

    if (!respuesta.ok) {
      const errores = {
        401: 'Finnhub rechazó la clave de API.',
        403: 'Finnhub denegó el acceso a este recurso. Revisa permisos y plan.',
        429: 'Se alcanzó el límite de consultas de Finnhub.'
      };

      throw new Error(
        errores[respuesta.status]
        || `Finnhub respondió HTTP ${respuesta.status}.`
      );
    }

    const datos = await respuesta.json();

    if (!datos || typeof datos !== 'object') {
      throw new Error('Finnhub devolvió una respuesta inesperada.');
    }

    if (datos.error) {
      throw new Error(
        'Finnhub devolvió un error en el contenido de la respuesta.'
      );
    }

    return datos;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(
        'Finnhub superó el tiempo de espera. No se reintentó automáticamente.'
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function validarTicker(valor) {
  const ticker = String(valor || '').trim().toUpperCase();

  if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) {
    throw new Error('Ticker inválido. Ejemplo: AAPL o MSFT.');
  }

  return ticker;
}

function numero(valor) {
  return typeof valor === 'number' && Number.isFinite(valor)
    ? valor
    : null;
}

async function obtenerCotizacion(valor) {
  const ticker = validarTicker(valor);
  const datos = await consultar('/quote', { symbol: ticker });

  const precio = numero(datos.c);
  const timestamp = numero(datos.t);

  if (
    precio === null || precio <= 0 ||
    timestamp === null || timestamp <= 0
  ) {
    throw new Error(
      `No se recibió una cotización válida y fechada para ${ticker}.`
    );
  }

  const fecha = new Date(timestamp * 1000);

  if (Number.isNaN(fecha.getTime())) {
    throw new Error('La cotización contiene una fecha inválida.');
  }

  return {
    ticker,
    precio,
    variacion: numero(datos.d),
    variacionPorcentual: numero(datos.dp),
    apertura: numero(datos.o),
    maximoSesion: numero(datos.h),
    minimoSesion: numero(datos.l),
    cierreAnterior: numero(datos.pc),
    fechaCotizacion: fecha.toISOString(),
    consultadoEn: new Date().toISOString(),
    fuente: 'Finnhub'
  };
}

async function obtenerEmpresa(valor) {
  const ticker = validarTicker(valor);

  const datos = await consultar('/stock/profile2', {
    symbol: ticker
  });

  if (
    typeof datos.name !== 'string' ||
    !datos.name.trim() ||
    typeof datos.ticker !== 'string' ||
    !datos.ticker.trim()
  ) {
    throw new Error(
      `No se recibió un perfil válido para ${ticker}.`
    );
  }

  const tickerDevuelto = datos.ticker.trim().toUpperCase();

  if (tickerDevuelto !== ticker) {
    console.warn('[A1 identidad de empresa]', JSON.stringify({
      solicitado: ticker,
      devuelto: tickerDevuelto
    }));

    throw new Error(
      'El perfil del proveedor no corresponde al ticker solicitado.'
    );
  }

  return {
    ticker: tickerDevuelto,
    nombre: datos.name,
    moneda: datos.currency || null,
    bolsa: datos.exchange || null,
    industria: datos.finnhubIndustry || null,
    pais: datos.country || null,
    sitioWeb: datos.weburl || null,
    fuente: 'Finnhub',
    consultadoEn: new Date().toISOString()
  };
}

async function obtenerMetricas(valor) {
  const ticker = validarTicker(valor);

  const datos = await consultar('/stock/metric', {
    symbol: ticker,
    metric: 'all'
  });

  const metricas = datos.metric;

  if (
    !metricas ||
    typeof metricas !== 'object' ||
    Array.isArray(metricas) ||
    !Object.keys(metricas).length
  ) {
    throw new Error(
      `No se recibieron métricas financieras para ${ticker}.`
    );
  }

  return {
    ticker,
    metricas,
    series: datos.series || null,
    fuente: 'Finnhub',
    consultadoEn: new Date().toISOString()
  };
}

async function buscarEmpresas(valor) {
  const consulta = String(valor || '').trim();

  if (consulta.length < 2 || consulta.length > 80) {
    throw new Error('Escribe entre 2 y 80 caracteres.');
  }

  const datos = await consultar('/search', {
    q: consulta,
    exchange: 'US'
  });

  if (!Array.isArray(datos.result)) {
    throw new Error('Finnhub devolvió una búsqueda inválida.');
  }

  const vistos = new Set();
  const items = [];

  for (const item of datos.result) {
    const ticker = String(item.symbol || '').trim().toUpperCase();
    const nombre = String(item.description || '').trim();
    const tipo = String(item.type || '').trim();

    // Filtro conservador: acciones ordinarias identificadas por Finnhub.
    if (tipo !== 'Common Stock') continue;
    if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) continue;
    if (!nombre || vistos.has(ticker)) continue;

    vistos.add(ticker);

    items.push({
      ticker,
      nombre,
      tipo,
      simboloMostrado: item.displaySymbol || ticker
    });

    if (items.length >= 12) break;
  }

  return {
    consulta,
    items,
    fuente: 'Finnhub',
    consultadoEn: new Date().toISOString()
  };
}

async function buscarEmpresas(valor) {
  const consulta = String(valor || '').trim();

  if (consulta.length < 2 || consulta.length > 80) {
    throw new Error('Escribe entre 2 y 80 caracteres.');
  }

  const datos = await consultar('/search', {
    q: consulta,
    exchange: 'US'
  });

  if (!Array.isArray(datos.result)) {
    throw new Error('Finnhub devolvió una búsqueda inválida.');
  }

  const vistos = new Set();
  const items = [];

  for (const item of datos.result) {
    const ticker = String(item.symbol || '').trim().toUpperCase();
    const nombre = String(item.description || '').trim();
    const tipo = String(item.type || '').trim();

    // Filtro conservador: acciones ordinarias identificadas por Finnhub.
    if (tipo !== 'Common Stock') continue;
    if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) continue;
    if (!nombre || vistos.has(ticker)) continue;

    vistos.add(ticker);

    items.push({
      ticker,
      nombre,
      tipo,
      simboloMostrado: item.displaySymbol || ticker
    });

    if (items.length >= 12) break;
  }

  return {
    consulta,
    items,
    fuente: 'Finnhub',
    consultadoEn: new Date().toISOString()
  };
}

async function obtenerNoticiasEmpresa(valor) {
  const ticker = validarTicker(valor);

  const hasta = new Date();
  const desde = new Date(hasta.getTime() - 7 * 86400000);

  const fechaISO = fecha => fecha.toISOString().slice(0, 10);

  const datos = await consultar('/company-news', {
    symbol: ticker,
    from: fechaISO(desde),
    to: fechaISO(hasta)
  });

  if (!Array.isArray(datos)) {
    throw new Error('Finnhub no devolvió una lista de noticias.');
  }

  const vistos = new Set();
  const items = [];

  const limpiar = (valor, maximo) =>
    typeof valor === 'string'
      ? valor.replace(/\s+/g, ' ').trim().slice(0, maximo)
      : '';

  for (const noticia of datos) {
    const titular = limpiar(noticia.headline, 500);
    const timestamp = numero(noticia.datetime);

    if (!titular || !timestamp || timestamp <= 0) continue;

    // Evita aceptar publicaciones futuras o fuera del periodo solicitado.
    if (
      timestamp * 1000 > hasta.getTime() + 5 * 60000 ||
      timestamp * 1000 < desde.getTime()
    ) continue;

    let url;

    try {
      const enlace = new URL(noticia.url);

      if (!['https:', 'http:'].includes(enlace.protocol)) continue;
      if (enlace.username || enlace.password) continue;

      url = enlace.href;
    } catch {
      continue;
    }

    if (vistos.has(url)) continue;
    vistos.add(url);

    items.push({
      idProveedor: noticia.id ?? null,
      titular,
      resumen: limpiar(noticia.summary, 2000),
      publicadoEn: new Date(timestamp * 1000).toISOString(),
      medio: limpiar(noticia.source, 150) || 'No identificado',
      url,
      fuenteDistribucion: 'Finnhub',
      articuloCompletoDisponible: false
    });
  }

  items.sort((a, b) => b.publicadoEn.localeCompare(a.publicadoEn));

  return {
    ticker,
    desde: fechaISO(desde),
    hasta: fechaISO(hasta),
    consultadoEn: new Date().toISOString(),
    criterioSeleccion: 'Hasta 12 noticias recientes, sin duplicados de URL',
    items: items.slice(0, 12)
  };
}

module.exports = {
  obtenerCotizacion,
  obtenerEmpresa,
  obtenerMetricas,
  buscarEmpresas,
  obtenerNoticiasEmpresa
};