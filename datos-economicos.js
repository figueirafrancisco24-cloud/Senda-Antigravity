// datos-economicos.js — Series económicas de Venezuela usadas en la pestaña "Portafolio"
//
// CÓMO ACTUALIZAR CADA MES (2 minutos):
//   1) INPC_MENSUAL: cuando el BCV publique la inflación del mes, agrega una línea nueva.
//      Ejemplo: '2026-10': 7.9,   (el valor es la variación mensual en %)
//   2) BCV_CIERRES: al terminar el mes, agrega el último valor del dólar oficial BCV de ese mes.
//      Ejemplo: '2026-10': 905.1234,
// La tasa de HOY no se escribe aquí: el programa la toma sola desde el BCV.

module.exports = {
  FUENTES: {
    inpc: 'BCV · Índice Nacional de Precios al Consumidor (variación mensual)',
    bcv: 'BCV · tipo de cambio oficial USD (cierre de cada mes; tasa de hoy en vivo)'
  },

  // Inflación mensual en % (INPC publicado por el BCV)
  INPC_MENSUAL: {
    '2026-01': 32.6,
    '2026-02': 14.6,
    '2026-03': 13.1,
    '2026-04': 10.6,
    '2026-05': 6.3,
    '2026-06': 13.8,
    '2026-07': 19.9,
    '2026-08': 8.9,
    '2026-09': 8.4
  },

  // Dólar oficial BCV (Bs por USD) al último día hábil de cada mes
  BCV_CIERRES: {
    '2025-12': 301.3709,
    '2026-01': 367.3069,
    '2026-02': 417.3579,
    '2026-03': 473.8702,
    '2026-04': 487.1192,
    '2026-05': 549.3716,
    '2026-06': 623.0223,
    '2026-07': 746.6297,
    '2026-08': 794.9917,
    '2026-09': 859.0629
  }
};
