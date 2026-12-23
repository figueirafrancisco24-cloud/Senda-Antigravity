 'use strict';
const crypto=require('node:crypto');
const {prepararEmpresa,comparar}=require('./rebalanceo-comparativa-service');
function registrarComparativa(router,pool,obtenerBase){
  let cola=Promise.resolve();
  const privados=new Set();
  const sanear=e=>{
    let s=String(e?.message||'Error al preparar la comparación.');
    for(const k of ['GEMINI_API_KEY','FINNHUB_API_KEY','ALPHAVANTAGE_API_KEY','DATABASE_URL','JWT_SECRET']){const v=process.env[k];if(v)s=s.split(v).join('[OCULTO]');}
    return s.replace(/(?:https?|postgresql?):\/\/\S+/gi,'[URL_OCULTA]').slice(0,600);
  };
  async function contexto(req){
    const id=Number(req.params.id),ticker=String(req.params.ticker||'').trim().toUpperCase();
    if(!/^[1-9]\d*$/.test(req.params.id)||!Number.isSafeInteger(id)||id>2147483647||!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker))throw Object.assign(new Error('Parámetros inválidos.'),{status:400});
    const p=(await pool.query('SELECT id,motivo,periodo,riesgo_por_accion,modo FROM portafolios WHERE id=$1 AND usuario_id=$2',[id,req.user.id])).rows[0];
    if(!p)throw Object.assign(new Error('Portafolio no encontrado.'),{status:404});
    if(![15,20,25].includes(Number(p.riesgo_por_accion))||!['3-5','5-7','7-10'].includes(p.periodo)||typeof p.motivo!=='string'||p.motivo.trim().length<5||p.motivo.length>500)throw new Error('Perfil inválido.');
    const lotes=(await pool.query(`SELECT simbolo,lote,to_char(fecha_compra,'YYYY-MM-DD') AS fecha,monto::float8 AS monto,cantidad::float8 AS cantidad,moneda
      FROM portafolio_lotes WHERE portafolio_id=$1 ORDER BY simbolo,lote`,[id])).rows;
    if(!lotes.some(l=>l.simbolo===ticker))throw new Error('El origen no tiene compras registradas.');
    const firma={version:'salud-individual-1',uid:req.user.id,id,ticker,modelo:process.env.GEMINI_MODEL,
      motivo:p.motivo.trim(),periodo:p.periodo,riesgo:Number(p.riesgo_por_accion),lotes};
    const saludKey=crypto.createHash('sha256').update(JSON.stringify(firma)).digest('hex');
    const clave=crypto.createHash('sha256').update('comparativa-candidata-1|'+saludKey).digest('hex');
    return{id,ticker,p,lotes,saludKey,clave};
  }
  async function guardar(clave,estado,resultado){
    await pool.query('UPDATE rebalanceo_comparativa_cache SET estado=$2,resultado=$3::jsonb,actualizado_en=NOW() WHERE clave=$1',[clave,estado,JSON.stringify(resultado)]);
  }
  async function ejecutar(c,salud){
    let conn=null,locked=false,descartar=false;
    const lock=[parseInt(c.clave.slice(0,8),16)|0,parseInt(c.clave.slice(8,16),16)|0];
    try{
      conn=await pool.connect();locked=(await conn.query('SELECT pg_try_advisory_lock($1::int,$2::int) AS ok',lock)).rows[0].ok;
      if(!locked)return;
      const terminado=(await conn.query("SELECT estado,actualizado_en FROM rebalanceo_comparativa_cache WHERE clave=$1",[c.clave])).rows[0];
      if(terminado?.estado==='completa')return;
      const simbolos=[...new Set(c.lotes.map(l=>l.simbolo))];
      const empresas=[],faltantes=[];
      const hoy=new Date(Date.now()-4*3600000).toISOString().slice(0,10);
      await guardar(c.clave,'preparando',{total:simbolos.length,procesadas:0});
      for(const ticker of simbolos){
        const ls=c.lotes.filter(l=>l.simbolo===ticker);
        try{
          if(ls.some(l=>l.moneda!=='USD'||!Number.isFinite(l.monto)||l.monto<=0||!Number.isFinite(l.cantidad)||l.cantidad<=0||l.fecha>hoy))throw new Error('Lotes no válidos en USD o fechas futuras.');
          empresas.push(prepararEmpresa(await obtenerBase(ticker),c.p,ticker));
        }catch(e){faltantes.push({ticker,motivo:sanear(e)});console.warn('[Comparativa]',JSON.stringify({ticker,etapa:'evidencias',motivo:sanear(e)}));}
        await guardar(c.clave,'preparando',{total:simbolos.length,procesadas:empresas.length+faltantes.length,faltantes});
      }
      if(faltantes.some(f=>f.ticker===c.ticker)||empresas.length<2){await guardar(c.clave,'incompleta',{faltantes,resumen:'No se comparó toda la cartera porque faltan evidencias utilizables. No se seleccionó un destino.'});return;}
      const posiciones=empresas.map(e=>{
        const ls=c.lotes.filter(l=>l.simbolo===e.ticker),coste=ls.reduce((s,l)=>s+l.monto,0),cantidad=ls.reduce((s,l)=>s+l.cantidad,0);
        return{ticker:e.ticker,industria:e.industria,costeRegistrado:coste,cantidad,valorActual:cantidad*e.precio,fechaPrecio:e.fechaPrecio,
          rendimientoRegistrado:(cantidad*e.precio/coste-1)*100};
      });
      const fuente=posiciones.find(p=>p.ticker===c.ticker);
      if(!fuente||fuente.rendimientoRegistrado> -Number(c.p.riesgo_por_accion)/2+1e-9){await guardar(c.clave,'incompleta',{resumen:'El origen ya no alcanza el umbral de vigilancia en la nueva cotización. No se seleccionó un destino.'});return;}
      const total=posiciones.reduce((s,p)=>s+p.valorActual,0);
      posiciones.forEach(p=>{p.pesoActual=total>0?p.valorActual/total*100:null;});
      // No utilizar una decisión de reducción si las evidencias del origen cambian de contexto registrado.
      await guardar(c.clave,'evaluando',{total:simbolos.length,procesadas:simbolos.length});
      const resultado=await comparar({perfil:c.p,origen:c.ticker,empresas,posiciones,salud:salud.resultado});
      await guardar(c.clave,'completa',{resultado,posiciones,generadoEn:new Date().toISOString(),
        coberturaEmpresasCompleta:faltantes.length===0,excluidas:faltantes,menorRiesgoCuantitativoDemostrado:false,automatizarOperacion:false,
        validacion:'Estructura y referencias comprobadas; afirmaciones no certificadas. Comparación cualitativa, no optimización de cartera.'});
    }catch(e){console.warn('[Comparativa]',JSON.stringify({ticker:c.ticker,etapa:'comparacion',motivo:sanear(e)}));try{await guardar(c.clave,'error',{error:sanear(e)});}catch{console.warn('[Comparativa] No se pudo guardar el diagnóstico.');}}
    finally{if(conn){if(locked)try{await conn.query('SELECT pg_advisory_unlock($1::int,$2::int)',lock);}catch{descartar=true;}conn.release(descartar);}privados.delete(c.clave);}
  }
  router.post('/portafolios/:id/comparativa/:ticker',async(req,res)=>{
    try{
      if(req.get('origin')!==`${req.protocol}://${req.get('host')}`)return res.status(403).json({error:'Origen no permitido.'});
      const c=await contexto(req);
      const previa=(await pool.query('SELECT estado,resultado,actualizado_en FROM rebalanceo_comparativa_cache WHERE clave=$1',[c.clave])).rows[0];
      if(previa){
        const edad=Date.now()-new Date(previa.actualizado_en).getTime();
        if(['pendiente','preparando','evaluando'].includes(previa.estado)&&edad<10*60000)return res.status(202).json({estado:previa.estado,resultado:previa.resultado});
        if(['pendiente','preparando','evaluando'].includes(previa.estado)&&privados.has(c.clave))return res.status(202).json({estado:previa.estado,resultado:previa.resultado});
        if(previa.estado==='completa')return res.json({...previa,desdeCache:true});
        if(['error','incompleta'].includes(previa.estado)&&edad<15*60000)return res.json({...previa,desdeCache:true});
      }
      const registro=(await pool.query("SELECT resultado FROM rebalanceo_salud_cache WHERE clave=$1",[c.saludKey])).rows[0];
      if(!registro?.resultado?.resultado?.accion)return res.status(409).json({error:'Se necesita el estudio individual vigente de este contexto.'});
      if(privados.has(c.clave))return res.status(202).json({estado:'pendiente'});
      await pool.query(`INSERT INTO rebalanceo_comparativa_cache(clave,portafolio_id,ticker,estado,resultado) VALUES($1,$2,$3,'pendiente','{}'::jsonb)
        ON CONFLICT(clave) DO UPDATE SET estado='pendiente',resultado='{}'::jsonb,actualizado_en=NOW()`,[c.clave,c.id,c.ticker]);
      privados.add(c.clave);cola=cola.catch(()=>{}).then(()=>ejecutar(c,registro.resultado));
      res.status(202).json({estado:'pendiente'});
    }catch(e){res.status(e.status||502).json({error:sanear(e)});}
  });
  router.get('/portafolios/:id/comparativa/:ticker',async(req,res)=>{
    try{
      const c=await contexto(req);
      const row=(await pool.query('SELECT estado,resultado,actualizado_en FROM rebalanceo_comparativa_cache WHERE clave=$1',[c.clave])).rows[0];
      if(!row)return res.status(404).json({error:'No hay una comparación para el contexto actual.'});
      const edad=Date.now()-new Date(row.actualizado_en).getTime();
      if(['preparando','evaluando','pendiente'].includes(row.estado)&&edad>10*60000&&!privados.has(c.clave))return res.json({estado:'interrumpida',resultado:{error:'El trabajo pudo interrumpirse al reiniciar el servidor.'}});
      res.json(row);
    }catch(e){res.status(e.status||502).json({error:sanear(e)});}
  });
}
module.exports={registrarComparativa};
