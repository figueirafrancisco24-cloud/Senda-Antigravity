'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');

const {
  obtenerHistoricoMensual
} = require('./alphavantage-client');

const CARPETA = path.join(__dirname, 'datos-locales');
const VIGENCIA_MS = 24 * 60 * 60 * 1000;
const PAUSA_ERROR_MS = 15 * 60 * 1000;

const pendientes = new Map();
const erroresRecientes = new Map();

function validarHistorico(datos, ticker) {
  if (
    !datos ||
    datos.ticker !== ticker ||
    !Array.isArray(datos.barras) ||
    !datos.barras.length
  ) {
    throw new Error('Histórico local inválido.');
  }

  if (!datos.barras.every(barra =>
    typeof barra.fecha === 'string' &&
    Number.isFinite(barra.cierreAjustado) &&
    barra.cierreAjustado > 0
  )) {
    throw new Error('El histórico contiene observaciones inválidas.');
  }

  return datos;
}

async function cargar(ticker) {
  const archivo = path.join(CARPETA, `${ticker}-mensual.json`);

  let local = null;
  let problemaLocal = false;

  try {
    local = validarHistorico(
      JSON.parse(await fs.readFile(archivo, 'utf8')),
      ticker
    );
  } catch (error) {
    if (error.code !== 'ENOENT') {
      problemaLocal = true;
    }
  }

  const descargadoEn = local
    ? Date.parse(local.consultadoEn)
    : NaN;

  const edad = Date.now() - descargadoEn;

  if (
    local &&
    Number.isFinite(edad) &&
    edad >= 0 &&
    edad < VIGENCIA_MS
  ) {
    return {
      historico: local,
      reutilizado: true,
      actualizacionFallida: false,
      advertencia: null
    };
  }

  const errorAnterior = erroresRecientes.get(ticker);

  if (
    errorAnterior &&
    Date.now() - errorAnterior < PAUSA_ERROR_MS
  ) {
    if (local) {
      return {
        historico: local,
        reutilizado: true,
        actualizacionFallida: true,
        advertencia:
          'No se pudo actualizar el histórico. '
          + 'Se utiliza una descarga anterior con su fecha indicada.'
      };
    }

    throw new Error(
      'El proveedor no pudo entregar el histórico recientemente. '
      + 'Espera unos minutos antes de volver a intentarlo.'
    );
  }

  let nuevo;

  try {
    nuevo = validarHistorico(
      await obtenerHistoricoMensual(ticker),
      ticker
    );
  } catch (error) {
    if (erroresRecientes.size >= 200) {
      erroresRecientes.delete(erroresRecientes.keys().next().value);
    }

    erroresRecientes.set(ticker, Date.now());

    console.error(`[Histórico ${ticker}] ${error.message}`);

    if (local) {
      return {
        historico: local,
        reutilizado: true,
        actualizacionFallida: true,
        advertencia:
          'No se pudo actualizar el histórico. '
          + 'Se utiliza una descarga anterior con su fecha indicada.'
      };
    }

    throw new Error(
      problemaLocal
        ? 'La copia local no es válida y no se pudo descargar otra.'
        : 'No se pudo obtener el histórico. Puede deberse a cuota, '
          + 'acceso o disponibilidad del proveedor.'
    );
  }

  erroresRecientes.delete(ticker);

  let advertencia = null;
  const temporal = archivo + '.tmp';

  try {
    await fs.mkdir(CARPETA, { recursive: true });

    await fs.writeFile(
      temporal,
      JSON.stringify(nuevo, null, 2),
      'utf8'
    );

    await fs.rename(temporal, archivo);
  } catch {
    advertencia =
      'El histórico se descargó, pero no pudo guardarse localmente.';

    console.error(`[Histórico ${ticker}] No se pudo guardar la copia.`);

    await fs.unlink(temporal).catch(() => {});
  }

  return {
    historico: nuevo,
    reutilizado: false,
    actualizacionFallida: false,
    advertencia
  };
}

async function obtenerHistoricoConCache(valor) {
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
  obtenerHistoricoConCache
};