from pathlib import Path
from datetime import datetime
import shutil
import subprocess
import tempfile

root=Path.cwd()
server_path=root/'server.js'
html_path=root/'public/index.html'
server=server_path.read_text(encoding='utf-8')
html=html_path.read_text(encoding='utf-8')

def cambiar(texto, viejo, nuevo, nombre):
    if texto.count(viejo)!=1:
        raise SystemExit('Detenido: no coincide '+nombre+'. No se modifico nada.')
    return texto.replace(viejo,nuevo,1)

module="'use strict';\nconst jwt = require('jsonwebtoken');\nconst crypto = require('crypto');\nmodule.exports = function crearGestor(secret) {\n  const IDLE = 15 * 60 * 1000;\n  const ABS = 8 * 60 * 60 * 1000;\n  const registros = new Map();\n  function verificar(token) {\n    const p = jwt.verify(token, secret, {algorithms:['HS256']});\n    const s = registros.get(p.jti);\n    const ahora = Date.now();\n    if (!s || s.id !== p.id || ahora >= s.fin || ahora - s.actividad >= IDLE) {\n      if (p.jti) registros.delete(p.jti);\n      throw new Error('Sesion vencida');\n    }\n    return p;\n  }\n  function estado(token) {\n    const p = verificar(token); const s = registros.get(p.jti);\n    return {expiraEn:Math.min(s.fin,s.actividad+IDLE), inactividadMs:IDLE};\n  }\n  const limpieza = setInterval(() => {\n    const ahora = Date.now();\n    for (const [id,s] of registros) {\n      if (ahora >= s.fin || ahora-s.actividad >= IDLE) registros.delete(id);\n    }\n  },60000);\n  limpieza.unref();\n  return {\n    verificar, estado,\n    crear(user) {\n      const ahora=Date.now(); const jti=crypto.randomUUID();\n      const token=jwt.sign({id:user.id,usuario:user.usuario,jti},secret,\n        {algorithm:'HS256',expiresIn:'8h'});\n      registros.set(jti,{id:user.id,actividad:ahora,fin:ahora+ABS});\n      return token;\n    },\n    actividad(token) {\n      const p=verificar(token);\n      registros.get(p.jti).actividad=Date.now();\n      return estado(token);\n    },\n    revocar(token) {\n      try { const p=jwt.verify(token,secret,{algorithms:['HS256']}); registros.delete(p.jti); }\n      catch {}\n    }\n  };\n};\n"
client="(() => {\n  'use strict';\n  if (location.pathname === '/login' || location.pathname === '/login.html') return;\n  let ocupado=false, pendiente=false, ultimoEnvio=0;\n  let limite=0, cerrado=false;\n  function salir() {\n    if (cerrado) return;\n    cerrado=true;\n    try {\n      sessionStorage.removeItem('lumen_vista_a1_v2');\n      sessionStorage.removeItem('lumen_pestana_activa');\n    } catch {}\n    location.replace('/login?motivo=sesion');\n  }\n  async function consultar(actividad) {\n    if (ocupado || cerrado) return;\n    ocupado=true;\n    const ctrl=new AbortController();\n    const temporizador=setTimeout(()=>ctrl.abort(),8000);\n    try {\n      const r=await fetch('/api/auth/'+(actividad?'actividad':'estado'),{\n        method:actividad?'POST':'GET', credentials:'same-origin',cache:'no-store',\n        headers:actividad?{'X-Lumen-Activity':'1'}:undefined,\n        signal:ctrl.signal\n      });\n      if (r.status===401) { salir(); return; }\n      if (!r.ok) throw new Error('Estado no disponible');\n      const d=await r.json();\n      if (Number.isFinite(d.expiraEn)) limite=d.expiraEn;\n    } catch {\n      if (limite && Date.now()>=limite) salir();\n    } finally { clearTimeout(temporizador);ocupado=false; }\n  }\n  function pulso() {\n    if (cerrado) return;\n    if (ocupado) return;\n    const enviar=pendiente && !document.hidden && Date.now()-ultimoEnvio>=15000;\n    if (enviar) { pendiente=false;ultimoEnvio=Date.now(); }\n    consultar(enviar);\n  }\n  for (const tipo of ['pointerdown','keydown','wheel','touchstart']) {\n    document.addEventListener(tipo,e=>{\n      if (!e.isTrusted || document.hidden) return;\n      pendiente=true;\n      if (Date.now()-ultimoEnvio>=15000) pulso();\n    },{passive:true});\n  }\n  document.addEventListener('visibilitychange',()=>{\n    if (!document.hidden) consultar(false);\n  });\n  window.addEventListener('pageshow',()=>consultar(false));\n  setInterval(pulso,15000);\n  consultar(false);\n})();\n"
if (root/'sesiones-locales.cjs').exists() or (root/'public/sesion-inactividad.js').exists():
    raise SystemExit('Ya existe el modulo nuevo; no se modifico nada.')
server=cambiar(server, "const isProd = process.env.NODE_ENV === 'production';", "const isProd = process.env.NODE_ENV === 'production';\nconst sesionesLocales = require('./sesiones-locales.cjs')(JWT_SECRET);", 'inicio de sesiones')
server=cambiar(server, "maxAge: 7 * 24 * 3600 * 1000", "maxAge: 8 * 3600 * 1000", 'duracion de cookie')
server=cambiar(server, "const token = jwt.sign({ id: user.id, usuario: user.usuario }, JWT_SECRET, { expiresIn: '7d' });", "const token = sesionesLocales.crear(user);", 'emision de token')
server=cambiar(server, "jwt.verify(t, JWT_SECRET)", "sesionesLocales.verificar(t)", 'cuentas guardadas')
if server.count("jwt.verify(req.cookies.lumen_session, JWT_SECRET)")!=3:
    raise SystemExit('Detenido: verificaciones JWT inesperadas. No se modifico nada.')
server=server.replace("jwt.verify(req.cookies.lumen_session, JWT_SECRET)","sesionesLocales.verificar(req.cookies.lumen_session)")
server=cambiar(server, "catch { res.status(401).json({ error: 'No autenticado.' }); }", "catch { res.clearCookie('lumen_session'); res.clearCookie('lumen_accounts'); res.status(401).json({ error: 'Sesion vencida. Inicia sesion nuevamente.' }); }", 'rechazo de sesion')
server=cambiar(server,
    "const restantes = all ? [] : getAccounts(req).filter((a) => a.id !== actualId);",
    "const cuentasDisponibles = getAccounts(req);\n  for (const cuenta of cuentasDisponibles) {\n    if (all || cuenta.id === actualId) sesionesLocales.revocar(cuenta.token);\n  }\n  sesionesLocales.revocar(req.cookies.lumen_session);\n  const restantes = all ? [] : cuentasDisponibles.filter((a) => a.id !== actualId);",
    'revocacion al salir')
rutas="""
// LUMEN_SESIONES_LOCALES_V1: solo proceso local; no usar en multiples instancias.
app.get('/api/auth/estado', requireAuth, (req, res) => {
  res.set('Cache-Control','no-store');
  res.json(sesionesLocales.estado(req.cookies.lumen_session));
});
app.post('/api/auth/actividad', requireAuth, (req, res) => {
  const origen=req.get('origin');
  const esperado=req.protocol+'://'+req.get('host');
  if (req.get('X-Lumen-Activity') !== '1' || (origen && origen!==esperado)) {
    return res.status(403).json({error:'Origen de actividad no permitido.'});
  }
  res.set('Cache-Control','no-store');
  res.json(sesionesLocales.actividad(req.cookies.lumen_session));
});
"""
server=cambiar(server, "// ---------- Cuentas y sesion ----------", "",'unused') if False else server
ancla="app.get('/api/auth/me', requireAuth,"
if server.count(ancla)!=1:
    raise SystemExit('No se encontro /api/auth/me de forma unica.')
server=server.replace(ancla,rutas+'\n'+ancla,1)
html=cambiar(html, '<script src="session.js"></script>', '<script src="session.js"></script>\n  <script src="sesion-inactividad.js"></script>', 'script de inactividad')
archivos={server_path:server,html_path:html,root/'sesiones-locales.cjs':module,root/'public/sesion-inactividad.js':client}
with tempfile.TemporaryDirectory() as td:
    for ruta in (server_path,root/'sesiones-locales.cjs',root/'public/sesion-inactividad.js'):
        temporal=Path(td)/ruta.name
        temporal.write_text(archivos[ruta],encoding='utf-8')
        resultado=subprocess.run(['node','--check',str(temporal)],capture_output=True,text=True)
        if resultado.returncode:
            raise SystemExit('Error de sintaxis. No se modifico nada.\n'+resultado.stderr)
backup=root/'datos-locales/sp500/respaldos'/('sesiones-'+datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
backup.mkdir(parents=True,exist_ok=False)
for ruta in (server_path,html_path): shutil.copy2(ruta,backup/ruta.name)
for ruta,contenido in archivos.items(): ruta.write_text(contenido,encoding='utf-8')
print('Parche de sesiones locales aplicado y sintaxis comprobada.')
print('Respaldo:',backup)
