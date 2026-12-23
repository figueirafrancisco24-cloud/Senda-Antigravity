# Continuidad de LumenCapital — 4 de noviembre de 2026

Rama: `luis/integracion-a1`.

## Instalación en el equipo de Francisco

1. Guardar o confirmar su trabajo local antes de actualizar la rama. No usar reset --hard. Antes del pull, respaldar su .env de forma privada FUERA del repositorio: al dejar de versionarlo, Git podría retirarlo de su copia al actualizar. Después recrearlo localmente con sus propios valores.
2. Actualizar `luis/integracion-a1` desde origin; si hay conflicto, resolverlo sin forzar.
3. Ejecutar `npm ci` desde la raíz (dependencias propias de cada equipo).
4. Crear/seleccionar su base PostgreSQL y ejecutar `sql/2026-11-04-esquema-completo.sql`.
5. Copiar `.env.example` a `.env` y completar las credenciales en privado.
6. Elegir un puerto libre (3000 o 3001) y ejecutar `npm start`.
7. Abrir la dirección indicada por Node y recargar el navegador.

El SQL incluye estructura, NO usuarios, compras, contraseñas, respuestas de Gemini ni datos del equipo de Luis.
En una base nueva debe registrar su propia cuenta. Requiere disponibilidad de la extensión citext y permisos para crear tablas.
El nombre de base y contraseña de DATABASE_URL son los de su computadora, no los de Luis.
No usar los instaladores históricos sobre estos archivos si las fases ya están integradas.
No es necesario Python para ejecutar la aplicación: el runtime sigue siendo Node.js/JavaScript.

## Estado funcional esperado de esta entrega

- Persistencia de pestaña principal, según módulo local integrado.
- Flujo A1 automático con propósito incluido; buscador visible.
- Selección A1/B1 compartida y paso 4; guardar no ejecuta operaciones reales.
- Caché de análisis A1 en a1_analisis_diarios.
- Simulación A1 suspendida por interruptores en a1-api.js y public/a1-panel.js; su código permanece.
- Alpha Vantage continúa con EMA20/50/200 y RSI14. NO se implementó una migración de esos indicadores a Finnhub.
- Selector corregido: función actual() presente.
- Seguimiento por tolerancia 15/20/25 del portafolio: vigilancia a mitad del límite, crítico al límite.
- Estudio de salud individual y caché de una hora por contexto.
- Comparación CUALITATIVA: solo desde un estudio vigente que propone evaluar_reduccion.
- Si faltan evidencias de una posición, la comparación se informa incompleta, sin destino elegido.
- No hay cálculo validado de covarianzas, optimización cuantitativa ni demostración de menor riesgo total.
- Ningún módulo ejecuta órdenes bursátiles.

## Límites y pendientes

- Las capas nuevas no han sido comprobadas de extremo a extremo con proveedores reales en todos los escenarios.
- No confundir pruebas de sintaxis/contrato con validación financiera del resultado.
- Monitorización bajo solicitudes de la aplicación, no un servicio continuo con el navegador cerrado.
- Los trabajos de comparación en curso pueden interrumpirse al reiniciar Node.
- Las cachés de contexto no tienen una limpieza automática completa.
- Cuotas de Alpha Vantage, Finnhub y Gemini siguen vigentes; no hay garantía de datos completos.
- Costes reconstruidos mediante cotizaciones históricas no son ejecuciones de compra verificadas.
- Recuperación completa de todos los campos de un borrador ante cierres o trabajo offline sigue pendiente de revisión.
- Persisten avisos CSP de depuración/inline en la versión observada; no debilitarlos con unsafe-inline para ocultarlos.
- Revisar el efecto de modificar compras, tolerancia o composición en la reevaluación de cachés.
- Credenciales previamente expuestas: rotarlas; eliminarlas del último commit no elimina su historial.

## Fuera del push preparado

No se añaden pruebas, instaladores Python, respaldos, .env real, node_modules, datos-locales ni cachés del equipo.
Los archivos .env y node_modules que estuvieran rastreados se retiran del índice, conservando sus copias locales.
No se reescribe el historial remoto y no se fuerza el push.
