'use strict';

const API_URL = 'https://www.alphavantage.co/query';

function fechaValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return false;
  }

  const fecha = new Date(valor + 'T00:00:00Z');

  return !Number.isNaN(fecha.getTime())
    && fecha.toISOString().slice(0, 10) === valor;
}

function positivo(valor, campo, fecha) {
  if (
    valor === null ||
    valor === undefined ||
    String(valor).trim() === ''
  ) {
    throw new Error(`Falta ${campo} en ${fecha}.`);
  }

  const numero = Number(valor);

  if (!Number.isFinite(numero) || numero <= 0) {
    throw new Error(`${campo} inválido en ${fecha}.`);
  }

  return numero;
}

function noNegativo(valor, campo, fecha) {
  if (
    valor === null ||
    valor === undefined ||
    String(valor).trim() === ''
  ) {
    throw new Error(`Falta ${campo} en ${fecha}.`);
  }

  const numero = Number(valor);

  if (!Number.isFinite(numero) || numero < 0) {
    throw new Error(`${campo} inválido en ${fecha}.`);
  }

  return numero;
}

async function obtenerHistoricoMensual(valor) {
  const ticker = String(valor || '').trim().toUpperCase();
  const clave = process.env.ALPHAVANTAGE_API_KEY?.trim();

  if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) {
    throw new Error('Ticker inválido.');
  }

  if (!clave) {
    throw new Error('Falta ALPHAVANTAGE_API_KEY.');
  }

  const url = new URL(API_URL);

  url.searchParams.set('function', 'TIME_SERIES_MONTHLY_ADJUSTED');
  url.searchParams.set('symbol', ticker);
  url.searchParams.set('apikey', clave);

  const controlador = new AbortController();
  const timeout = setTimeout(() => controlador.abort(), 30000);

  try {
    const respuesta = await fetch(url, {
      signal: controlador.signal,
      headers: { Accept: 'application/json' }
    });

    if (!respuesta.ok) {
      throw new Error(
        `Alpha Vantage respondió HTTP ${respuesta.status}.`
      );
    }

    const datos = await respuesta.json();

    // Alpha Vantage puede devolver avisos dentro de un HTTP 200.
    // No imprimimos la respuesta completa ni la URL con la clave.
    if (datos['Error Message']) {
      throw new Error(
        'Alpha Vantage rechazó la solicitud o el símbolo.'
      );
    }

    if (datos.Note || datos.Information) {
      throw new Error(
        'Alpha Vantage devolvió un aviso de acceso, cuota o disponibilidad. '
        + 'No se recibió un histórico utilizable. '
        + 'Revisa la cuenta antes de repetir la consulta.'
      );
    }

    const serie = datos['Monthly Adjusted Time Series'];

    if (
      !serie ||
      typeof serie !== 'object' ||
      Array.isArray(serie)
    ) {
      throw new Error(
        'La respuesta no contiene Monthly Adjusted Time Series.'
      );
    }

    const barras = Object.entries(serie).map(([fecha, fila]) => {
      if (!fechaValida(fecha) || !fila || typeof fila !== 'object') {
        throw new Error('La serie contiene una fila inválida.');
      }

      return {
        fecha,
        cierre: positivo(fila['4. close'], 'Cierre', fecha),
        cierreAjustado: positivo(
          fila['5. adjusted close'],
          'Cierre ajustado',
          fecha
        ),
        dividendo: noNegativo(
          fila['7. dividend amount'],
          'Dividendo',
          fecha
        )
      };
    }).sort((a, b) => a.fecha.localeCompare(b.fecha));

    if (!barras.length) {
      throw new Error('El histórico recibido está vacío.');
    }

    return {
      ticker,
      fuente: 'Alpha Vantage',
      frecuencia: 'mensual',
      consultadoEn: new Date().toISOString(),
      barras,
      aviso:
        'Cierre y cierre ajustado son campos diferentes. '
        + 'La consulta no confirma la moneda ni la metodología '
        + 'completa de ajustes del proveedor.'
    };
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(
        'La consulta superó 30 segundos. No se reintentó automáticamente.'
      );
    }

    // Evita propagar mensajes de transporte con información de conexión.
    if (error instanceof TypeError) {
      throw new Error(
        'No se pudo completar la conexión con Alpha Vantage.'
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function seleccionarPeriodo(barras, anios, hoy = new Date()) {
  if (![1,2, 3].includes(anios)) {
    throw new Error('El periodo debe ser de dos o tres años.');
  }

  if (!Array.isArray(barras) || !barras.length) {
    throw new Error('No hay barras históricas.');
  }

  // Excluimos el mes actual para no tratarlo como un mes completado.
  const mesActual = hoy.toISOString().slice(0, 7);

  const completas = barras
    .filter(barra => barra.fecha.slice(0, 7) < mesActual)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));

  const meses = anios * 12;
  const puntos = completas.slice(-(meses + 1));

  if (puntos.length !== meses + 1) {
    throw new Error(
      `Se requieren ${meses + 1} cierres mensuales para ${anios} años.`
    );
  }

  // No basta con contar filas: verificamos meses consecutivos.
  let anterior = null;

  for (const punto of puntos) {
    const [anio, mes] = punto.fecha.slice(0, 7).split('-').map(Number);
    const indiceMes = anio * 12 + mes - 1;

    if (anterior !== null && indiceMes !== anterior + 1) {
      throw new Error(
        `Hay meses faltantes o duplicados cerca de ${punto.fecha}.`
      );
    }

    anterior = indiceMes;
  }

  return {
    anios,
    meses,
    desde: puntos[0].fecha,
    hasta: puntos[puntos.length - 1].fecha,
    puntos,
    criterio: 'Cierres mensuales consecutivos; se excluye el mes actual'
  };
}

module.exports = {
  obtenerHistoricoMensual,
  seleccionarPeriodo
};
