 'use strict';
const crypto=require('node:crypto');
const {evaluarSalud}=require('./rebalanceo-salud-service');
const {obtenerCotizacion}=require('./finnhub-client');
function registrarSaludRebalanceo(router,pool,obtenerBase) {
  const enCurso=new Map(); const enfriamiento=new Map(); const usuariosOcupados=new Set();
  let tabla;
  function asegurar(){
    if(!tabla) tabla=pool.query(`CREATE TABLE IF NOT EXISTS rebalanceo_salud_cache (
      clave CHAR(64) PRIMARY KEY, portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
      ticker VARCHAR(15) NOT NULL, resultado JSONB NOT NULL, creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
      .catch(e=>{tabla=null;throw e;});
    return tabla;
  }
  // LUMEN_COMPACTO_V1: un estudio guardado se descarta solo si la posicion se recupera por encima de -5 % o ya no existe.
  router.post('/portafolios/:id/salud-vigencia',async(req,res)=>{
    const id=Number(req.params.id);
    if(!/^[1-9]\d*$/.test(req.params.id)||!Number.isSafeInteger(id)||id>2147483647) return res.status(400).json({error:'Portafolio inválido.'});
    if(req.get('origin')!==`${req.protocol}://${req.get('host')}`) return res.status(403).json({error:'Origen no permitido.'});
    const lista=Array.isArray(req.body&&req.body.tickers)?req.body.tickers:[];
    const tickers=[...new Set(lista.map(t=>String(t||'').trim().toUpperCase()))].filter(t=>/^[A-Z][A-Z0-9.-]{0,14}$/.test(t)).slice(0,60);
    if(!tickers.length) return res.json({eliminados:[]});
    try {
      if(!(await pool.query('SELECT 1 FROM portafolios WHERE id=$1 AND usuario_id=$2',[id,req.user.id])).rowCount) return res.status(404).json({error:'Portafolio no encontrado.'});
      await asegurar();
      const con=(await pool.query('SELECT DISTINCT ticker FROM rebalanceo_salud_cache WHERE portafolio_id=$1 AND ticker=ANY($2::text[])',[id,tickers])).rows.map(r=>r.ticker);
      const eliminados=[];
      if(con.length){
        const lotes=(await pool.query('SELECT simbolo,monto::float8 AS monto,cantidad::float8 AS cantidad FROM portafolio_lotes WHERE portafolio_id=$1 AND simbolo=ANY($2::text[])',[id,con])).rows;
        for(const t of con){
          try {
            const propios=lotes.filter(l=>l.simbolo===t);
            let borrar=!propios.length;
            if(!borrar){
              const coste=propios.reduce((s,l)=>s+l.monto,0),cant=propios.reduce((s,l)=>s+l.cantidad,0);
              const cot=await obtenerCotizacion(t);
              const edad=Date.now()-Date.parse(cot.fechaCotizacion);
              const rend=(cant*cot.precio/coste-1)*100;
              borrar=Number.isFinite(rend)&&Number.isFinite(edad)&&edad>=-300000&&edad<=7*86400000&&rend>-5;
            }
            if(borrar){await pool.query('DELETE FROM rebalanceo_salud_cache WHERE portafolio_id=$1 AND ticker=$2',[id,t]);try{await pool.query('DELETE FROM rebalanceo_comparativa_cache WHERE portafolio_id=$1 AND ticker=$2',[id,t]);}catch(_){/* tabla aun no creada */}eliminados.push(t);}
          } catch(e) { console.warn('[Rebalanceo salud]',JSON.stringify({ticker:t,etapa:'vigencia',motivo:String(e&&e.message||'').replace(/(?:https?|postgresql?):\/\/\S+/gi,'[URL_OCULTA]').slice(0,200)})); }
        }
      }
      res.json({eliminados});
    } catch(e) {
      console.warn('[Rebalanceo salud]',JSON.stringify({etapa:'vigencia',motivo:String(e&&e.message||'').replace(/(?:https?|postgresql?):\/\/\S+/gi,'[URL_OCULTA]').slice(0,200)}));
      res.status(502).json({error:'No se pudo revisar la vigencia de los estudios.'});
    }
  });
  router.post('/portafolios/:id/salud/:ticker',async(req,res)=>{
    const id=Number(req.params.id), ticker=String(req.params.ticker||'').trim().toUpperCase();
    if(!/^[1-9]\d*$/.test(req.params.id)||!Number.isSafeInteger(id)||id>2147483647||!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker))
      return res.status(400).json({error:'Portafolio o ticker inválido.'});
    if(req.get('origin')!==`${req.protocol}://${req.get('host')}`) return res.status(403).json({error:'Origen no permitido.'});
    const uid=req.user.id;
    let stage='perfil';
    try {
      const p=(await pool.query('SELECT id,motivo,periodo,riesgo_por_accion,modo FROM portafolios WHERE id=$1 AND usuario_id=$2',[id,uid])).rows[0];
      if(!p) return res.status(404).json({error:'Portafolio no encontrado.'});
      if(![15,20,25].includes(Number(p.riesgo_por_accion))||!['3-5','5-7','7-10'].includes(p.periodo)||typeof p.motivo!=='string'||p.motivo.trim().length<5||p.motivo.length>500)
        return res.status(422).json({error:'Perfil incompleto o tolerancia inválida.'});
      const lotes=(await pool.query(`SELECT simbolo,lote,to_char(fecha_compra,'YYYY-MM-DD') AS fecha,
        monto::float8 AS monto,cantidad::float8 AS cantidad,moneda FROM portafolio_lotes
        WHERE portafolio_id=$1 ORDER BY simbolo,lote`,[id])).rows;
      const propios=lotes.filter(l=>l.simbolo===ticker);
      if(!propios.length) return res.status(404).json({error:'Esta acción no tiene compras registradas en el portafolio.'});
      const hoy=new Date(Date.now()-4*3600000).toISOString().slice(0,10);
      if(propios.some(l=>l.moneda!=='USD'||!Number.isFinite(l.monto)||l.monto<=0||!Number.isFinite(l.cantidad)||l.cantidad<=0||l.fecha>hoy))
        return res.status(422).json({error:'Se requieren lotes válidos en USD y no futuros para evaluar esta posición.'});
      const firma=JSON.stringify({version:'salud-individual-1',uid,id,ticker,modelo:process.env.GEMINI_MODEL,
        motivo:p.motivo.trim(),periodo:p.periodo,riesgo:Number(p.riesgo_por_accion),lotes});
      const clave=crypto.createHash('sha256').update(firma).digest('hex');
      stage='almacenamiento'; await asegurar();
      // Puede haber como máximo una generación simultánea de este contexto en esta base.
      const previa=(await pool.query("SELECT resultado FROM rebalanceo_salud_cache WHERE clave=$1",[clave])).rows[0];
      if(previa) return res.json({portafolioId:id,desdeCache:true,alcance:'salud_individual',salud:previa.resultado});
      const fallo=enfriamiento.get(clave);
      if(fallo&&Date.now()-fallo<15*60000) return res.status(429).json({error:'Este estudio falló recientemente. Espera quince minutos antes de repetirlo.'});
      if(enCurso.has(clave)||usuariosOcupados.has(uid)) return res.status(409).json({error:'Ya tienes un estudio de salud en curso. Espera a que finalice.'});
      enCurso.set(clave,true);usuariosOcupados.add(uid);
      let conn=null,bloqueado=false,descartar=false;
      const lock=[parseInt(clave.slice(0,8),16)|0,parseInt(clave.slice(8,16),16)|0];
      try {
        conn=await pool.connect();
        bloqueado=(await conn.query('SELECT pg_try_advisory_lock($1::int,$2::int) AS ok',lock)).rows[0].ok;
        if(!bloqueado) return res.status(409).json({error:'Este contexto ya está siendo evaluado por otro proceso.'});
        const otra=(await conn.query("SELECT resultado FROM rebalanceo_salud_cache WHERE clave=$1",[clave])).rows[0];
        if(otra) return res.json({portafolioId:id,desdeCache:true,alcance:'salud_individual',salud:otra.resultado});
        stage='cotizacion';
        const cot=await obtenerCotizacion(ticker);
        const edad=Date.now()-Date.parse(cot.fechaCotizacion);
        if(!Number.isFinite(edad)||edad< -300000||edad>7*86400000) throw new Error('No hay una cotización reciente y fechada.');
        const coste=propios.reduce((s,l)=>s+l.monto,0), cantidad=propios.reduce((s,l)=>s+l.cantidad,0);
        const rendimiento=(cantidad*cot.precio/coste-1)*100;
        const tolerancia=Number(p.riesgo_por_accion);
        if(rendimiento> -tolerancia/2+1e-9) return res.json({portafolioId:id,fueraDeVigilancia:true,rendimiento,tolerancia});
        const composicion=Object.values(lotes.reduce((acc,l)=>{
          const a=acc[l.simbolo]||(acc[l.simbolo]={simbolo:l.simbolo,moneda:l.moneda,costeRegistrado:0,cantidad:0});
          a.costeRegistrado+=l.monto;a.cantidad+=l.cantidad;return acc;
        },{}));
        stage='evidencias';
        const base=await obtenerBase(ticker);const paquete=structuredClone(base.paquete);
        paquete.contextoPortafolio={portafolioId:id,origen:'postgresql',perfilObjetivo:'moderado',proposito:p.motivo.trim(),
          horizonte:p.periodo,toleranciaPorAccion:tolerancia,unidadTolerancia:'porcentaje',evaluacionDeIdoneidadCompleta:false};
        paquete.faltantes=paquete.faltantes.filter(f=>f.bloque!=='perfil_usuario');
        const posicion={simbolo:ticker,costeRegistrado:coste,cantidad,precioPromedio:coste/cantidad,
          precioObservado:cot.precio,fechaPrecio:cot.fechaCotizacion,rendimiento,tolerancia,
          umbralVigilancia:-tolerancia/2,umbralCritico:-tolerancia,
          estado:rendimiento<=-tolerancia+1e-9?'critica':'vigilancia',
          base:'lotes_registrados_no_ejecuciones_verificadas'};
        stage='salud';
        const salud=await evaluarSalud({paquete,posicion,composicion});
        stage='almacenamiento';
        await conn.query(`INSERT INTO rebalanceo_salud_cache(clave,portafolio_id,ticker,resultado)
          VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(clave) DO UPDATE SET resultado=EXCLUDED.resultado,creado_en=NOW()`,
          [clave,id,ticker,JSON.stringify(salud)]);
        try{await conn.query('DELETE FROM rebalanceo_salud_cache WHERE portafolio_id=$1 AND ticker=$2 AND clave<>$3',[id,ticker,clave]);}catch(_){/* limpieza opcional */}
        res.json({portafolioId:id,desdeCache:false,alcance:'salud_individual',salud});
      } catch(e) {
        if(enfriamiento.size>500) enfriamiento.clear();
        enfriamiento.set(clave,Date.now());throw e;
      } finally {
        if(conn){if(bloqueado)try{await conn.query('SELECT pg_advisory_unlock($1::int,$2::int)',lock);}catch{descartar=true;}conn.release(descartar);}
        enCurso.delete(clave);usuariosOcupados.delete(uid);
      }
    } catch(e) {
      console.warn('[Rebalanceo salud]',JSON.stringify({ticker,etapa:stage}));
      // Solo se muestran mensajes controlados; nunca se registran credenciales ni respuestas crudas.
      let mensaje=stage==='almacenamiento'?'No se pudo guardar o consultar el estudio de salud.':stage==='perfil'?'No se pudo cargar el contexto guardado.':String(e.message||'Estudio no disponible.');
      for(const k of ['GEMINI_API_KEY','FINNHUB_API_KEY','ALPHAVANTAGE_API_KEY','DATABASE_URL','JWT_SECRET']){
        const secret=process.env[k];if(secret)mensaje=mensaje.split(secret).join('[OCULTO]');
      }
      mensaje=mensaje.replace(/(?:https?|postgresql?):\/\/\S+/gi,'[URL_OCULTA]').slice(0,700);
      res.status(502).json({error:mensaje,etapa:stage,noEsVeredictoNegativo:true});
    }
  });
}
module.exports={registrarSaludRebalanceo};
