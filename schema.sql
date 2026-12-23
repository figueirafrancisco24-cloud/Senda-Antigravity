-- LumenCapital: esquema consolidado para el traspaso a Francisco.
-- Ejecutar en la base de datos de la aplicación, no en una base administrativa.
-- Incluye el esquema base de GitHub y las tres tablas de caché de esta sesión.
-- No copia usuarios, contraseñas, compras ni respuestas de Gemini.
BEGIN;
SET LOCAL search_path TO public;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS usuarios (
    id SERIAL PRIMARY KEY,
    usuario CITEXT NOT NULL UNIQUE,
    correo CITEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    verificado BOOLEAN NOT NULL DEFAULT FALSE,
    intentos_fallidos INTEGER NOT NULL DEFAULT 0,
    bloqueado_hasta TIMESTAMPTZ,
    ultimo_login TIMESTAMPTZ,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS registros_pendientes (
    id SERIAL PRIMARY KEY,
    correo CITEXT UNIQUE NOT NULL,
    usuario CITEXT NOT NULL,
    password_hash TEXT NOT NULL,
    codigo_hash TEXT NOT NULL,
    intentos INTEGER NOT NULL DEFAULT 0,
    expira_en TIMESTAMPTZ NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS codigos_verificacion (
    id SERIAL PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    proposito TEXT NOT NULL,
    codigo_hash TEXT NOT NULL,
    intentos INTEGER NOT NULL DEFAULT 0,
    usado BOOLEAN NOT NULL DEFAULT FALSE,
    expira_en TIMESTAMPTZ NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_codigos_usuario
    ON codigos_verificacion(usuario_id, proposito, creado_en DESC);

CREATE TABLE IF NOT EXISTS portafolios (
    id SERIAL PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    motivo TEXT NOT NULL,
    periodo VARCHAR(10) NOT NULL,
    riesgo_por_accion SMALLINT NOT NULL,
    modo VARCHAR(4),
    nombre VARCHAR(40),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE portafolios ADD COLUMN IF NOT EXISTS modo VARCHAR(4);
ALTER TABLE portafolios ADD COLUMN IF NOT EXISTS nombre VARCHAR(40);
CREATE INDEX IF NOT EXISTS idx_portafolios_usuario
    ON portafolios(usuario_id, creado_en DESC);

CREATE TABLE IF NOT EXISTS portafolio_activos (
    id SERIAL PRIMARY KEY,
    portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
    simbolo VARCHAR(15) NOT NULL,
    nombre TEXT,
    bolsa VARCHAR(30),
    moneda VARCHAR(8),
    agregado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(portafolio_id, simbolo)
);
CREATE TABLE IF NOT EXISTS portafolio_lotes (
    id SERIAL PRIMARY KEY,
    portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
    simbolo VARCHAR(15) NOT NULL,
    lote SMALLINT NOT NULL,
    fecha_compra DATE NOT NULL,
    monto NUMERIC(18,2) NOT NULL,
    precio_unitario NUMERIC(18,6) NOT NULL,
    cantidad NUMERIC(24,8) NOT NULL,
    moneda VARCHAR(8),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(portafolio_id, simbolo, lote)
);

-- Análisis A1 diario por activo y contexto privado.
CREATE TABLE IF NOT EXISTS a1_analisis_diarios (
    clave CHAR(64) PRIMARY KEY,
    portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
    ticker VARCHAR(15) NOT NULL,
    fecha_local DATE NOT NULL,
    analisis JSONB NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_a1_analisis_diarios_portafolio
    ON a1_analisis_diarios(portafolio_id, fecha_local);

-- Estudio individual de salud: vigencia aplicada por JavaScript.
CREATE TABLE IF NOT EXISTS rebalanceo_salud_cache (
    clave CHAR(64) PRIMARY KEY,
    portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
    ticker VARCHAR(15) NOT NULL,
    resultado JSONB NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Preparación y comparación cualitativa de alternativas.
CREATE TABLE IF NOT EXISTS rebalanceo_comparativa_cache (
    clave CHAR(64) PRIMARY KEY,
    portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
    ticker VARCHAR(15) NOT NULL,
    estado VARCHAR(20) NOT NULL,
    resultado JSONB NOT NULL DEFAULT '{}'::jsonb,
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- IF NOT EXISTS no repara una tabla anterior con columnas incompatibles.
-- Se detiene la transacción si falta una columna de los nuevos contratos.
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
          ('a1_analisis_diarios','clave','character(64)'),
          ('a1_analisis_diarios','portafolio_id','integer'),
          ('a1_analisis_diarios','ticker','character varying(15)'),
          ('a1_analisis_diarios','fecha_local','date'),
          ('a1_analisis_diarios','analisis','jsonb'),
          ('a1_analisis_diarios','creado_en','timestamp with time zone'),
          ('rebalanceo_salud_cache','clave','character(64)'),
          ('rebalanceo_salud_cache','portafolio_id','integer'),
          ('rebalanceo_salud_cache','ticker','character varying(15)'),
          ('rebalanceo_salud_cache','resultado','jsonb'),
          ('rebalanceo_salud_cache','creado_en','timestamp with time zone'),
          ('rebalanceo_comparativa_cache','clave','character(64)'),
          ('rebalanceo_comparativa_cache','portafolio_id','integer'),
          ('rebalanceo_comparativa_cache','ticker','character varying(15)'),
          ('rebalanceo_comparativa_cache','estado','character varying(20)'),
          ('rebalanceo_comparativa_cache','resultado','jsonb'),
          ('rebalanceo_comparativa_cache','actualizado_en','timestamp with time zone')
        ) AS x(tabla,columna,tipo)
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.' || r.tabla)
              AND a.attname = r.columna AND a.attnum > 0
              AND NOT a.attisdropped
              AND format_type(a.atttypid,a.atttypmod) = r.tipo
        ) THEN
            RAISE EXCEPTION 'Estructura incompatible: %.% (se espera %). No se borraron datos; revisar la tabla existente.',
                r.tabla,r.columna,r.tipo;
        END IF;
    END LOOP;
END $$;
COMMIT;
