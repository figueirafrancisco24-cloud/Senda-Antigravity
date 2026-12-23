 'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { Client, types } = require('pg');
types.setTypeParser(1082, x => x);
const T = 'public.simulacion_precios_mensuales';
const FUENTE = 'Yahoo Finance via yfinance; Close';
async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const url = new URL(process.env.DATABASE_URL);
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) || decodeURIComponent(url.pathname) !== '/teg') {
    throw new Error('Destino distinto de teg local. Operacion cancelada.');
  }
  const archivo = path.join(__dirname,'datos-locales/sp500/precios_completo.csv');
  const hash = crypto.createHash('sha256').update(fs.readFileSync(archivo)).digest('hex');
  const lectura = spawnSync('python', ['-c', `
import csv,json,sys
with open(sys.argv[1], newline='', encoding='utf-8') as f:
    r=csv.DictReader(f)
    if r.fieldnames != ['ticker','fecha','precio_cierre','moneda','fuente','ajuste','validado']:
        raise ValueError('Cabecera inesperada')
    rows=list(r)
for x in rows:
    if x['validado'] not in ('True','False','true','false'):
        raise ValueError('Booleano inesperado')
    x['validado']=x['validado'].lower()=='true'
print(json.dumps(rows))
`, archivo], {encoding:'utf8', maxBuffer:30*1024*1024});
  if (lectura.status !== 0) throw new Error('No se pudo leer el CSV con Python. Activa .venv-historicos.');
  const filas = JSON.parse(lectura.stdout);
  if (filas.length !== 18457) throw new Error('Conteo del CSV diferente de 18457.');
  const claves = new Set(); const grupos = new Map();
  for (const r of filas) {
    if (!/^[A-Z][A-Z0-9.-]{0,19}$/.test(r.ticker) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(r.fecha) ||
        !Number.isFinite(Date.parse(r.fecha+'T00:00:00Z')) ||
        new Date(r.fecha+'T00:00:00Z').toISOString().slice(0,10) !== r.fecha ||
        r.fecha < '2023-10-01' || r.fecha >= '2026-11-01' ||
        !Number.isFinite(Number(r.precio_cierre)) || Number(r.precio_cierre)<=0 ||
        r.moneda!=='USD' || r.ajuste!=='splits' || r.fuente!==FUENTE) {
      throw new Error('Fila invalida: '+r.ticker);
    }
    const mes=r.fecha.slice(0,7); const clave=r.ticker+'|'+mes;
    if (claves.has(clave)) throw new Error('Duplicado ticker/mes.');
    claves.add(clave);
    if (!grupos.has(r.ticker)) grupos.set(r.ticker,[]);
    grupos.get(r.ticker).push(r);
  }
  const completos=[...grupos.values()].filter(g=>g.length===37 && g.every(r=>r.validado));
  const incompletos=[...grupos.values()].filter(g=>g.length<37 && g.every(r=>!r.validado));
  if (grupos.size!==503 || completos.length!==495 || incompletos.length!==8 || filas.filter(r=>r.validado).length!==18315) {
    throw new Error('Distribucion de cobertura diferente de la revisada.');
  }
  const c = new Client({connectionString:process.env.DATABASE_URL});
  await c.connect(); let transaccion=false;
  try {
    await c.query('BEGIN'); transaccion=true;
    await c.query("SET LOCAL lock_timeout = '10s'");
    await c.query(`LOCK TABLE ${T} IN SHARE ROW EXCLUSIVE MODE`);
    const anterior=(await c.query(`SELECT * FROM ${T} ORDER BY ticker,mes`)).rows;
    for (const r of anterior) {
      if (!claves.has(r.ticker+'|'+r.mes.slice(0,7)) || !['Perplexity Finance',FUENTE].includes(r.fuente)) {
        throw new Error('Existen registros ajenos al lote esperado; revisar antes de sustituir.');
      }
    }
    await c.query(`CREATE TEMP TABLE carga_sp500 ON COMMIT DROP AS
      SELECT ticker,fecha,date_trunc('month',fecha::timestamp)::date AS mes,
        precio_cierre,moneda,fuente,ajuste,validado
      FROM jsonb_to_recordset($1::jsonb) AS x(
        ticker text,fecha date,precio_cierre numeric,moneda text,
        fuente text,ajuste text,validado boolean)`,[JSON.stringify(filas)]);
    console.log('CSV comprobado: 18457 filas, 503 tickers, 495 series completas.');
    console.log('Registros actuales:',anterior.length);
    if (!aplicar) {
      await c.query('ROLLBACK'); transaccion=false;
      console.log('REVISION CORRECTA. Sin cambios. Usa --aplicar para importar.');
      return;
    }
    const carpeta=path.join(__dirname,'datos-locales/sp500/respaldos');
    fs.mkdirSync(carpeta,{recursive:true});
    const respaldo=path.join(carpeta,'antes-importacion-'+Date.now()+'.json');
    fs.writeFileSync(respaldo,JSON.stringify({tabla:T,creado_en:new Date().toISOString(),
      csv_sha256:hash,filas:anterior},null,2),{flag:'wx',mode:0o600});
    console.log('Respaldo anterior guardado:',path.basename(respaldo));
    await c.query(`INSERT INTO ${T}
      (ticker,fecha,precio_cierre,moneda,fuente,ajuste,validado)
      SELECT ticker,fecha,precio_cierre,moneda,fuente,ajuste,validado FROM carga_sp500
      ON CONFLICT (ticker,mes) DO UPDATE SET
        fecha=EXCLUDED.fecha,precio_cierre=EXCLUDED.precio_cierre,
        moneda=EXCLUDED.moneda,fuente=EXCLUDED.fuente,
        ajuste=EXCLUDED.ajuste,validado=EXCLUDED.validado,importado_en=now()`);
    const diferencias=await c.query(`SELECT COUNT(*)::int AS n FROM carga_sp500 s
      LEFT JOIN ${T} t USING(ticker,mes)
      WHERE t.ticker IS NULL OR
        ROW(t.fecha,t.precio_cierre,t.moneda,t.fuente,t.ajuste,t.validado)
        IS DISTINCT FROM
        ROW(s.fecha,s.precio_cierre,s.moneda,s.fuente,s.ajuste,s.validado)`);
    const total=await c.query(`SELECT COUNT(*)::int AS n FROM ${T}`);
    if (diferencias.rows[0].n!==0 || total.rows[0].n!==18457) {
      throw new Error('La verificacion posterior no coincide.');
    }
    const resumen=await c.query(`SELECT fuente,ajuste,validado,COUNT(*) AS filas,
      COUNT(DISTINCT ticker) AS tickers FROM ${T}
      GROUP BY fuente,ajuste,validado ORDER BY validado DESC`);
    await c.query('COMMIT'); transaccion=false;
    console.log('IMPORTACION CONFIRMADA.');
    console.table(resumen.rows);
    console.log('SHA256 CSV:',hash);
  } catch(e) {
    if (transaccion) { await c.query('ROLLBACK'); transaccion=false; }
    throw e;
  } finally { await c.end(); }
}
main().catch(e=>{
  console.error('Proceso detenido:',e.message && !/postgres(?:ql)?:\/\//i.test(e.message) ? e.message : 'Error de conexion.');
  process.exitCode=1;
});
