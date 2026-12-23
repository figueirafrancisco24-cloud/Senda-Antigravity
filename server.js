require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');
const { enviarCodigo } = require('./mailer');
const { getNews } = require('./news');
const { getTasas } = require('./tasas');
const { getLideres } = require('./market')
const { registrarSentimiento } = require('./sentimiento-api');
const { registrarPortafolios } = require('./portafolios-api');
const { registrarPosiciones } = require('./portafolios-posiciones-api'); // LUMEN_FICHAS_V1
const { registrarAnalisis } = require('./analisis-api');
const { registrarNoticias } = require('./noticias-api');
const { registrarA1 } = require('./a1-api');
const { registrarExtras } = require('./portafolios-extra-api');
const { registrarHistorico } = require('./historico-api');
const { registrarAnalisisCartera } = require('./analisis-cartera-api');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) { console.error('Falta JWT_SECRET en .env'); process.exit(1); }
const isProd = process.env.NODE_ENV === 'production';
const sesionesLocales = require('./sesiones-locales.cjs')(JWT_SECRET);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// SENDA: registro de aceptación de Términos y Condiciones y tablas auxiliares A1 / Simulación
const TERMINOS_VERSION = '2026-12-05';
pool.query(`CREATE TABLE IF NOT EXISTS terminos_aceptados (
  id BIGSERIAL PRIMARY KEY,
  usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  aceptado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  origen TEXT NOT NULL,
  UNIQUE (usuario_id, version)
)`)
  .then(() => pool.query(`ALTER TABLE registros_pendientes ADD COLUMN IF NOT EXISTS terminos_version TEXT, ADD COLUMN IF NOT EXISTS terminos_aceptados_en TIMESTAMPTZ`))
  .then(() => pool.query(`
    CREATE TABLE IF NOT EXISTS a1_analisis_diarios (
      clave CHAR(64) PRIMARY KEY,
      portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
      ticker VARCHAR(15) NOT NULL,
      fecha_local DATE NOT NULL,
      analisis JSONB NOT NULL,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_a1_analisis_diarios_portafolio ON a1_analisis_diarios(portafolio_id, fecha_local);
    CREATE TABLE IF NOT EXISTS rebalanceo_salud_cache (
      clave CHAR(64) PRIMARY KEY,
      portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
      ticker VARCHAR(15) NOT NULL,
      resultado JSONB NOT NULL,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS rebalanceo_comparativa_cache (
      clave CHAR(64) PRIMARY KEY,
      portafolio_id INTEGER NOT NULL REFERENCES portafolios(id) ON DELETE CASCADE,
      ticker VARCHAR(15) NOT NULL,
      estado VARCHAR(20) NOT NULL,
      resultado JSONB NOT NULL DEFAULT '{}'::jsonb,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS simulacion_precios_mensuales (
      id BIGSERIAL PRIMARY KEY,
      ticker VARCHAR(20) NOT NULL,
      fecha DATE NOT NULL,
      mes DATE NOT NULL,
      precio_cierre NUMERIC(18, 6) NOT NULL,
      moneda VARCHAR(8) NOT NULL DEFAULT 'USD',
      fuente TEXT NOT NULL,
      ajuste VARCHAR(32) NOT NULL DEFAULT 'splits',
      validado BOOLEAN NOT NULL DEFAULT TRUE,
      importado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (ticker, mes)
    );
    CREATE INDEX IF NOT EXISTS idx_sim_precios_ticker_mes ON simulacion_precios_mensuales(ticker, mes DESC);
  `))
  .catch((e) => console.error('Esquema inicial:', e.message));

const CODE_TTL_MIN = 10;
const MAX_CODE_ATTEMPTS = 5;
const MAX_LOGIN_FAILS = 5;
const LOCK_MIN = 15;
const RESEND_COOLDOWN_S = 60;
const MAX_ACCOUNTS = 5;

const app = express();
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"]
    }
  }
}));
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 100, standardHeaders: true, legacyHeaders: false,
  skip: (req) => req.method === 'GET',
  message: { error: 'Demasiadas solicitudes. Intenta de nuevo en unos minutos.' }
});
app.use('/api/auth', authLimiter);

// ---------- Utilidades ----------
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const genCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const hashCode = (c) => sha(String(c) + JWT_SECRET);
const reUser = /^[a-zA-Z0-9_.]{3,20}$/;
const reMail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function validarPassword(p) {
  if (typeof p !== 'string' || p.length < 8 || p.length > 72) return 'La contraseña debe tener entre 8 y 72 caracteres.';
  if (!/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/\d/.test(p)) return 'Incluye mayúscula, minúscula y número.';
  return null;
}
function iguales(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function errHttp(status, msg) { const e = new Error(msg); e.status = status; return e; }

// Códigos para recuperación de contraseña (cuentas ya verificadas)
async function crearCodigo(usuarioId, proposito) {
  const last = await pool.query(
    `SELECT creado_en FROM codigos_verificacion WHERE usuario_id=$1 AND proposito=$2 ORDER BY creado_en DESC LIMIT 1`, [usuarioId, proposito]);
  if (last.rows[0]) {
    const seg = (Date.now() - new Date(last.rows[0].creado_en).getTime()) / 1000;
    if (seg < RESEND_COOLDOWN_S) throw errHttp(429, `Espera ${Math.ceil(RESEND_COOLDOWN_S - seg)} s para reenviar el código.`);
  }
  await pool.query(`UPDATE codigos_verificacion SET usado=TRUE WHERE usuario_id=$1 AND proposito=$2 AND usado=FALSE`, [usuarioId, proposito]);
  const codigo = genCode();
  await pool.query(
    `INSERT INTO codigos_verificacion(usuario_id,proposito,codigo_hash,expira_en) VALUES($1,$2,$3, NOW() + ($4 || ' minutes')::interval)`,
    [usuarioId, proposito, hashCode(codigo), String(CODE_TTL_MIN)]);
  return codigo;
}
async function validarCodigo(usuarioId, proposito, codigo) {
  const r = await pool.query(
    `SELECT * FROM codigos_verificacion WHERE usuario_id=$1 AND proposito=$2 AND usado=FALSE ORDER BY creado_en DESC LIMIT 1`, [usuarioId, proposito]);
  const c = r.rows[0];
  if (!c) return { ok: false, msg: 'No hay un código activo. Solicita uno nuevo.' };
  if (new Date(c.expira_en) < new Date()) return { ok: false, msg: 'El código venció. Solicita uno nuevo.' };
  if (c.intentos >= MAX_CODE_ATTEMPTS) return { ok: false, msg: 'Demasiados intentos. Solicita un código nuevo.' };
  if (!iguales(hashCode(codigo), c.codigo_hash)) {
    await pool.query(`UPDATE codigos_verificacion SET intentos=intentos+1 WHERE id=$1`, [c.id]);
    return { ok: false, msg: `Código incorrecto. Intentos restantes: ${MAX_CODE_ATTEMPTS - c.intentos - 1}.` };
  }
  await pool.query(`UPDATE codigos_verificacion SET usado=TRUE WHERE id=$1`, [c.id]);
  return { ok: true };
}

// ---------- Sesiones (varias cuentas) ----------
const cookieOpts = { httpOnly: true, sameSite: 'strict', secure: isProd, maxAge: 8 * 3600 * 1000 };
function getAccounts(req) {
  let tokens = [];
  try { tokens = JSON.parse(req.cookies.lumen_accounts || '[]'); } catch (_) { tokens = []; }
  if (!Array.isArray(tokens)) tokens = [];
  const out = [];
  for (const t of tokens) {
    try { const p = sesionesLocales.verificar(t); out.push({ token: t, id: p.id, usuario: p.usuario }); } catch (_) {}
  }
  return out;
}
function writeAccounts(res, list) {
  res.cookie('lumen_accounts', JSON.stringify(list.map((a) => a.token)), cookieOpts);
}
function setSession(req, res, user) {
  const token = sesionesLocales.crear(user);
  const list = getAccounts(req).filter((a) => a.id !== user.id);
  list.push({ token, id: user.id, usuario: user.usuario });
  while (list.length > MAX_ACCOUNTS) list.shift();
  writeAccounts(res, list);
  res.cookie('lumen_session', token, cookieOpts);
}
function requireAuth(req, res, next) {
  try { req.user = sesionesLocales.verificar(req.cookies.lumen_session); next(); }
  catch { res.clearCookie('lumen_session'); res.clearCookie('lumen_accounts'); res.status(401).json({ error: 'Sesion vencida. Inicia sesion nuevamente.' }); }
}
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  if (e.status) return res.status(e.status).json({ error: e.message });
  console.error(e); res.status(500).json({ error: 'Error interno del servidor.' });
});

// ---------- Registro con verificación previa ----------
// El usuario NO se crea en la tabla "usuarios" hasta que ingrese el código correcto.
app.post('/api/auth/register', wrap(async (req, res) => {
  const { usuario, correo, password, aceptaTerminos } = req.body || {};
  if (aceptaTerminos !== true) return res.status(400).json({ error: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad.' });
  if (!reUser.test(usuario || '')) return res.status(400).json({ error: 'Usuario: 3-20 caracteres (letras, números, _ y .).' });
  if (!reMail.test(correo || '')) return res.status(400).json({ error: 'Correo inválido.' });
  const pe = validarPassword(password); if (pe) return res.status(400).json({ error: pe });

  const ex = await pool.query(`SELECT 1 FROM usuarios WHERE usuario=$1 OR correo=$2 LIMIT 1`, [usuario, correo]);
  if (ex.rows.length) return res.status(409).json({ error: 'El usuario o el correo ya están registrados.' });

  const prev = await pool.query(`SELECT creado_en FROM registros_pendientes WHERE correo=$1`, [correo]);
  if (prev.rows[0]) {
    const seg = (Date.now() - new Date(prev.rows[0].creado_en).getTime()) / 1000;
    if (seg < RESEND_COOLDOWN_S) throw errHttp(429, `Espera ${Math.ceil(RESEND_COOLDOWN_S - seg)} s para solicitar otro código.`);
  }
  const codigo = genCode();
  const hash = await bcrypt.hash(password, 12);
  await pool.query(
    `INSERT INTO registros_pendientes(correo, usuario, password_hash, codigo_hash, intentos, expira_en, creado_en, terminos_version, terminos_aceptados_en)
     VALUES($1,$2,$3,$4,0, NOW() + ($5 || ' minutes')::interval, NOW(), $6, NOW())
     ON CONFLICT (correo) DO UPDATE SET usuario=EXCLUDED.usuario, password_hash=EXCLUDED.password_hash,
       codigo_hash=EXCLUDED.codigo_hash, intentos=0, expira_en=EXCLUDED.expira_en, creado_en=NOW(),
       terminos_version=EXCLUDED.terminos_version, terminos_aceptados_en=EXCLUDED.terminos_aceptados_en`,
    [correo, usuario, hash, hashCode(codigo), String(CODE_TTL_MIN), TERMINOS_VERSION]);
  await enviarCodigo(correo, 'verificar_correo', codigo, usuario);
  res.json({ ok: true, correo });
}));

app.post('/api/auth/verify-email', wrap(async (req, res) => {
  const { correo, codigo } = req.body || {};
  if (!/^\d{6}$/.test(codigo || '')) return res.status(400).json({ error: 'El código debe tener 6 dígitos.' });
  const p = (await pool.query(`SELECT * FROM registros_pendientes WHERE correo=$1`, [correo || ''])).rows[0];
  if (!p) return res.status(400).json({ error: 'No hay un registro pendiente para este correo. Vuelve a registrarte.' });
  if (new Date(p.expira_en) < new Date()) return res.status(400).json({ error: 'El código venció. Solicita uno nuevo.' });
  if (p.intentos >= MAX_CODE_ATTEMPTS) return res.status(400).json({ error: 'Demasiados intentos. Solicita un código nuevo.' });
  if (!iguales(hashCode(codigo), p.codigo_hash)) {
    await pool.query(`UPDATE registros_pendientes SET intentos=intentos+1 WHERE id=$1`, [p.id]);
    return res.status(400).json({ error: `Código incorrecto. Intentos restantes: ${MAX_CODE_ATTEMPTS - p.intentos - 1}.` });
  }
  const client = await pool.connect();
  let user;
  try {
    await client.query('BEGIN');
    const dup = await client.query(`SELECT 1 FROM usuarios WHERE usuario=$1 OR correo=$2 LIMIT 1`, [p.usuario, p.correo]);
    if (dup.rows.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'El usuario o el correo ya están registrados.' }); }
    const ins = await client.query(
      `INSERT INTO usuarios(usuario, correo, password_hash, verificado, ultimo_login) VALUES($1,$2,$3,TRUE,NOW()) RETURNING id, usuario`,
      [p.usuario, p.correo, p.password_hash]);
    user = ins.rows[0];
    await client.query(`INSERT INTO terminos_aceptados(usuario_id, version, aceptado_en, origen) VALUES($1,$2,COALESCE($3, NOW()),'registro') ON CONFLICT (usuario_id, version) DO NOTHING`,
      [user.id, p.terminos_version || TERMINOS_VERSION, p.terminos_aceptados_en || null]);
    await client.query(`DELETE FROM registros_pendientes WHERE id=$1`, [p.id]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { client.release(); }
  setSession(req, res, user);
  res.json({ ok: true, usuario: user.usuario });
}));

app.post('/api/auth/resend-code', wrap(async (req, res) => {
  const { correo, proposito } = req.body || {};
  if (!['verificar_correo', 'reset_password'].includes(proposito)) return res.status(400).json({ error: 'Solicitud inválida.' });
  if (proposito === 'verificar_correo') {
    const p = (await pool.query(`SELECT id, usuario, correo, creado_en FROM registros_pendientes WHERE correo=$1`, [correo || ''])).rows[0];
    if (p) {
      const seg = (Date.now() - new Date(p.creado_en).getTime()) / 1000;
      if (seg < RESEND_COOLDOWN_S) throw errHttp(429, `Espera ${Math.ceil(RESEND_COOLDOWN_S - seg)} s para reenviar el código.`);
      const codigo = genCode();
      await pool.query(
        `UPDATE registros_pendientes SET codigo_hash=$1, intentos=0, expira_en=NOW() + ($2 || ' minutes')::interval, creado_en=NOW() WHERE id=$3`,
        [hashCode(codigo), String(CODE_TTL_MIN), p.id]);
      await enviarCodigo(p.correo, 'verificar_correo', codigo, p.usuario);
    }
  } else {
    const u = (await pool.query(`SELECT id, usuario, correo FROM usuarios WHERE correo=$1 AND verificado=TRUE`, [correo || ''])).rows[0];
    if (u) { const codigo = await crearCodigo(u.id, 'reset_password'); await enviarCodigo(u.correo, 'reset_password', codigo, u.usuario); }
  }
  res.json({ ok: true });
}));

// ---------- Login ----------
app.post('/api/auth/login', wrap(async (req, res) => {
  const { identificador, password, aceptaTerminos } = req.body || {};
  if (aceptaTerminos !== true) return res.status(400).json({ error: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad.' });
  if (!identificador || !password) return res.status(400).json({ error: 'Completa todos los campos.' });
  const u = (await pool.query(`SELECT * FROM usuarios WHERE verificado=TRUE AND (usuario=$1 OR correo=$1)`, [identificador])).rows[0];
  const generico = { error: 'Usuario o contraseña incorrectos.' };
  if (!u) { await bcrypt.compare(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv'); return res.status(401).json(generico); }
  if (u.bloqueado_hasta && new Date(u.bloqueado_hasta) > new Date()) {
    const min = Math.ceil((new Date(u.bloqueado_hasta) - Date.now()) / 60000);
    return res.status(423).json({ error: `Cuenta bloqueada temporalmente. Intenta en ${min} min.` });
  }
  const ok = await bcrypt.compare(password, u.password_hash);
  if (!ok) {
    const f = u.intentos_fallidos + 1;
    if (f >= MAX_LOGIN_FAILS) await pool.query(`UPDATE usuarios SET intentos_fallidos=0, bloqueado_hasta=NOW() + ($2 || ' minutes')::interval WHERE id=$1`, [u.id, String(LOCK_MIN)]);
    else await pool.query(`UPDATE usuarios SET intentos_fallidos=$2 WHERE id=$1`, [u.id, f]);
    return res.status(401).json(generico);
  }
  await pool.query(`UPDATE usuarios SET intentos_fallidos=0, bloqueado_hasta=NULL, ultimo_login=NOW() WHERE id=$1`, [u.id]);
  await pool.query(`INSERT INTO terminos_aceptados(usuario_id, version, origen) VALUES($1,$2,'login') ON CONFLICT (usuario_id, version) DO NOTHING`, [u.id, TERMINOS_VERSION]);
  setSession(req, res, u);
  res.json({ ok: true, usuario: u.usuario });
}));

// ---------- Recuperar contraseña ----------
app.post('/api/auth/forgot', wrap(async (req, res) => {
  const { correo } = req.body || {};
  if (!reMail.test(correo || '')) return res.status(400).json({ error: 'Correo inválido.' });
  const u = (await pool.query(`SELECT id, usuario, correo FROM usuarios WHERE correo=$1 AND verificado=TRUE`, [correo])).rows[0];
  if (u) {
    try { const codigo = await crearCodigo(u.id, 'reset_password'); await enviarCodigo(u.correo, 'reset_password', codigo, u.usuario); }
    catch (e) { if (e.status !== 429) throw e; }
  }
  res.json({ ok: true });
}));

app.post('/api/auth/reset', wrap(async (req, res) => {
  const { correo, codigo, password } = req.body || {};
  if (!/^\d{6}$/.test(codigo || '')) return res.status(400).json({ error: 'El código debe tener 6 dígitos.' });
  const pe = validarPassword(password); if (pe) return res.status(400).json({ error: pe });
  const u = (await pool.query(`SELECT id FROM usuarios WHERE correo=$1 AND verificado=TRUE`, [correo || ''])).rows[0];
  if (!u) return res.status(400).json({ error: 'Código incorrecto.' });
  const v = await validarCodigo(u.id, 'reset_password', codigo);
  if (!v.ok) return res.status(400).json({ error: v.msg });
  await pool.query(`UPDATE usuarios SET password_hash=$1, intentos_fallidos=0, bloqueado_hasta=NULL WHERE id=$2`, [await bcrypt.hash(password, 12), u.id]);
  res.json({ ok: true });
}));

// ---------- Cuentas y sesión ----------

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

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ usuario: req.user.usuario, id: req.user.id }));

app.get('/api/auth/accounts', requireAuth, (req, res) => {
  const cuentas = getAccounts(req).map((a) => ({ id: a.id, usuario: a.usuario }));
  res.json({ actual: req.user.id, cuentas });
});

app.post('/api/auth/switch', requireAuth, (req, res) => {
  const id = Number((req.body || {}).id);
  const acc = getAccounts(req).find((a) => a.id === id);
  if (!acc) return res.status(404).json({ error: 'Esa cuenta ya no está disponible en este dispositivo. Inicia sesión de nuevo.' });
  res.cookie('lumen_session', acc.token, cookieOpts);
  res.json({ ok: true, usuario: acc.usuario });
});

app.post('/api/auth/logout', (req, res) => {
  const all = !!(req.body && req.body.all);
  let actualId = null;
  try { actualId = sesionesLocales.verificar(req.cookies.lumen_session).id; } catch (_) {}
  const cuentasDisponibles = getAccounts(req);
  for (const cuenta of cuentasDisponibles) {
    if (all || cuenta.id === actualId) sesionesLocales.revocar(cuenta.token);
  }
  sesionesLocales.revocar(req.cookies.lumen_session);
  const restantes = all ? [] : cuentasDisponibles.filter((a) => a.id !== actualId);
  if (!restantes.length) {
    res.clearCookie('lumen_session'); res.clearCookie('lumen_accounts');
    return res.json({ ok: true, next: null });
  }
  const sig = restantes[restantes.length - 1];
  writeAccounts(res, restantes);
  res.cookie('lumen_session', sig.token, cookieOpts);
  res.json({ ok: true, next: sig.usuario });
});

app.get('/api/news', requireAuth, async (req, res) => {
  try { res.set('Cache-Control', 'no-store'); res.json(await getNews()); }
  catch (e) { console.error('Noticias:', e.message); res.status(502).json({ error: 'No se pudieron obtener las noticias.' }); }
});

app.get('/api/tasas', requireAuth, async (req, res) => {
  try { res.set('Cache-Control', 'no-store'); res.json(await getTasas()); }
  catch (e) { console.error('Tasas BCV:', e.message); res.status(502).json({ error: 'No se pudo obtener la tasa del BCV.' }); }
});

app.get('/api/auth/profile', requireAuth, wrap(async (req, res) => {
  const u = (await pool.query(`SELECT usuario, correo, ultimo_login FROM usuarios WHERE id=$1`, [req.user.id])).rows[0];
  if (!u) return res.status(404).json({ error: 'Usuario no encontrado.' });
  res.json({ usuario: u.usuario, correo: u.correo, ultimoLogin: u.ultimo_login });
}));

app.get('/api/mercado/lideres', requireAuth, async (req, res) => {
  try { res.set('Cache-Control', 'no-store'); res.json(await getLideres()); }
  catch (e) { console.error('Líderes de mercado:', e.message); res.status(502).json({ error: 'No se pudo obtener el listado de empresas.' }); }
});

registrarSentimiento(app, requireAuth);
registrarPortafolios(app, requireAuth, pool, wrap);
registrarPosiciones(app, requireAuth, pool, wrap);
registrarAnalisis(app, requireAuth, pool, wrap, getTasas);
registrarNoticias(app, requireAuth, pool, wrap);
registrarExtras(app, requireAuth, pool, wrap);
registrarHistorico(app, requireAuth, pool, wrap, getTasas);
registrarAnalisisCartera(app, requireAuth, pool, wrap, getTasas);
registrarA1(app, requireAuth, pool);

// ---------- Estáticos ----------
app.get('/index.html', (req, res) => res.redirect('/'));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.get('/', (req, res) => {
  try { sesionesLocales.verificar(req.cookies.lumen_session); res.sendFile(path.join(__dirname, 'public', 'index.html')); }
  catch { res.redirect('/login'); }
});
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));

// ---------- Limpieza ----------
async function limpiar() {
  try {
    await pool.query(`DELETE FROM registros_pendientes WHERE expira_en < NOW() - INTERVAL '1 hour'`);
    await pool.query(`DELETE FROM codigos_verificacion WHERE expira_en < NOW() - INTERVAL '24 hours'`);
  } catch (e) { console.error('Limpieza:', e.message); }
}
limpiar(); setInterval(limpiar, 10 * 60 * 1000);

app.listen(PORT, () => console.log(`Senda en http://localhost:${PORT}`));

// SENDA_V1
