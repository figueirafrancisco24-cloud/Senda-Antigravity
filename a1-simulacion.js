'use strict';

const { seleccionarPeriodo } = require('./alphavantage-client');

function simularInversion({
  historico,
  montoCentavos,
  anios,
  hoy = new Date()
}) {
  if (
    !Number.isSafeInteger(montoCentavos) ||
    montoCentavos <= 0 ||
    montoCentavos > 10000000000
  ) {
    throw new Error('Monto de simulación inválido.');
  }

  if (!historico || !Array.isArray(historico.barras)) {
    throw new Error('Histórico inválido.');
  }

  const periodo = seleccionarPeriodo(historico.barras, anios, hoy);
  const inicial = periodo.puntos[0].cierreAjustado;

  if (!Number.isFinite(inicial) || inicial <= 0) {
    throw new Error('Cierre ajustado inicial inválido.');
  }

  const capitalInicial = montoCentavos / 100;

  const puntos = periodo.puntos.map(barra => {
    if (
      !Number.isFinite(barra.cierreAjustado) ||
      barra.cierreAjustado <= 0
    ) {
      throw new Error(`Cierre ajustado inválido en ${barra.fecha}.`);
    }

    const factor = barra.cierreAjustado / inicial;

    return {
      fecha: barra.fecha,
      cierreAjustado: barra.cierreAjustado,
      valor: capitalInicial * factor,
      rendimientoPorcentual: (factor - 1) * 100
    };
  });

  const final = puntos[puntos.length - 1];
  const ganancia = final.valor - capitalInicial;

  return {
    ticker: historico.ticker,
    fuente: historico.fuente,
    historicoDescargadoEn: historico.consultadoEn,
    generadoEn: hoy.toISOString(),
    anios,
    desde: periodo.desde,
    hasta: periodo.hasta,
    capitalInicial,
    valorFinal: final.valor,
    ganancia,
    rendimientoPorcentual: final.rendimientoPorcentual,
    puntos,
    metodologia:
      'Capital inicial multiplicado por la razón entre '
      + 'el cierre ajustado de cada fecha y el cierre ajustado inicial.',
    limitaciones: [
      'Escenario retrospectivo, no predicción.',
      'Observaciones mensuales; no se muestran movimientos intramensuales.',
      'Finaliza en el último mes completado disponible en la copia local.',
      'No se descuentan comisiones ni impuestos.',
      'No se añaden dividendos separadamente a la serie ajustada.',
      'No representa una asignación recomendada ni compras reales.',
      'La moneda debe confirmarse con el perfil de la empresa.'
    ]
  };
}

module.exports = { simularInversion };