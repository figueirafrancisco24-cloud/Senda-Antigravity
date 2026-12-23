'use strict';

const DEFINICIONES = [
  {
    id: 'margenBruto',
    campo: 'grossMarginTTM',
    nombre: 'Margen bruto',
    unidad: 'porcentaje',
    periodo: 'TTM'
  },
  {
    id: 'margenOperativo',
    campo: 'operatingMarginTTM',
    nombre: 'Margen operativo',
    unidad: 'porcentaje',
    periodo: 'TTM'
  },
  {
    id: 'margenNeto',
    campo: 'netProfitMarginTTM',
    nombre: 'Margen neto',
    unidad: 'porcentaje',
    periodo: 'TTM'
  },
  {
    id: 'crecimientoIngresos',
    campo: 'revenueGrowthTTMYoy',
    nombre: 'Crecimiento interanual de ingresos',
    unidad: 'porcentaje',
    periodo: 'TTM frente al TTM del año anterior'
  },
  {
    id: 'crecimientoBpa',
    campo: 'epsGrowthTTMYoy',
    nombre: 'Crecimiento interanual del beneficio por acción',
    unidad: 'porcentaje',
    periodo: 'TTM frente al TTM del año anterior'
  },
  {
    id: 'bpa',
    campo: 'epsTTM',
    nombre: 'Beneficio por acción',
    unidad: 'moneda_por_accion',
    periodo: 'TTM'
  },
  {
    id: 'precioBeneficio',
    campo: 'peTTM',
    nombre: 'Relación precio / beneficio',
    unidad: 'veces',
    periodo: 'Según P/E TTM del proveedor'
  },
  {
    id: 'beta',
    campo: 'beta',
    nombre: 'Beta',
    unidad: 'ratio',
    periodo: 'Ventana de cálculo no identificada en este campo'
  },
  {
    id: 'liquidezCorriente',
    campo: 'currentRatioQuarterly',
    nombre: 'Ratio corriente',
    unidad: 'ratio',
    periodo: 'Trimestral'
  },
  {
    id: 'deudaPatrimonio',
    campo: 'totalDebt/totalEquityQuarterly',
    nombre: 'Deuda total / patrimonio',
    unidad: 'ratio',
    periodo: 'Trimestral'
  }
];

function esNumero(valor) {
  return typeof valor === 'number' && Number.isFinite(valor);
}

function normalizarFundamentales(metricas, contexto = {}) {
  const originales = metricas &&
    typeof metricas === 'object' &&
    !Array.isArray(metricas)
      ? metricas
      : {};

  const campos = DEFINICIONES.map(definicion => {
    const original = originales[definicion.campo];
    const disponible = esNumero(original);

    return {
      ...definicion,
      valor: disponible ? original : null,
      disponible,
      fuente: 'Finnhub',
      moneda: definicion.unidad === 'moneda_por_accion'
        ? contexto.moneda || null
        : null,
      fechaCierreFiscal: null,
      consultadoEn: contexto.consultadoEn || null
    };
  });

  const porId = Object.fromEntries(
    campos.map(campo => [campo.id, campo])
  );

  const disponibles = campos.filter(campo => campo.disponible).length;

  const observaciones = [
    'TTM identifica los últimos doce meses del dato financiero.',
    'La fecha de consulta no equivale al cierre del periodo fiscal.',
    'Los valores porcentuales recibidos se conservan sin multiplicarlos por 100.',
    'Los ratios no se presentan como porcentajes.',
    'No se infiere compatibilidad, calidad de inversión ni precio objetivo.'
  ];

  const pe = porId.precioBeneficio;

  if (pe.disponible && pe.valor <= 0) {
    observaciones.push(
      'El P/E recibido es cero o negativo: no debe tratarse como '
      + 'una señal automática de valoración barata.'
    );
  }

  const bpa = porId.bpa;

  if (bpa.disponible && bpa.valor <= 0) {
    observaciones.push(
      'El beneficio por acción recibido no es positivo.'
    );
  }

  return {
    version: '1.0',
    campos,
    cobertura: {
      disponibles,
      esperados: campos.length,
      faltantes: campos
        .filter(campo => !campo.disponible)
        .map(campo => campo.id)
    },
    observaciones,
    aptoParaRecomendar: false
  };
}

module.exports = {
  normalizarFundamentales
};