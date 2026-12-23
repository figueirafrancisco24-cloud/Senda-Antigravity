#!/usr/bin/env node
/*
 * aplicar-senda.js
 * Uso (desde la carpeta raíz del proyecto):   node aplicar-senda.js
 * - Hace copia de cada archivo que modifica en la carpeta respaldo-senda/
 * - Es seguro repetirlo: no vuelve a aplicar lo ya aplicado.
 * - Si no encuentra el punto exacto donde insertar un cambio, NO toca ese archivo y lo informa.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const RAIZ = process.cwd();
const RESPALDO = path.join(RAIZ, 'respaldo-senda');
const MARCA = 'SENDA_V1';
const CONTACTO = process.env.CONTACT_EMAIL || 'figueiralfj.usm@gmail.com';
const VERSION = '2026-12-05';
const FECHA = '5 de diciembre de 2026';
const LOGO_PNG_B64 = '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';

const informe = { escritos: [], sinCambios: [], omitidos: [], avisos: [] };

// ---------- utilidades ----------
const existe = (rel) => fs.existsSync(path.join(RAIZ, rel));
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
function respaldar(rel) {
  const origen = path.join(RAIZ, rel);
  if (!fs.existsSync(origen)) return;
  const destino = path.join(RESPALDO, rel);
  if (fs.existsSync(destino)) return;
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.copyFileSync(origen, destino);
}
function escribir(rel, contenido, binario) {
  const destino = path.join(RAIZ, rel);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  respaldar(rel);
  fs.writeFileSync(destino, contenido, binario ? undefined : 'utf8');
  informe.escritos.push(rel);
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- marca y logotipo ----------
const S_40 = 'M24.9 11.1A6.4 5.4 0 1 0 20 20A6.4 5.4 0 1 1 15.1 28.9';
const S_FAV = 'M19.7 9.4A4.8 4 0 1 0 16 16A4.8 4 0 1 1 12.3 22.6';
const LOGO_L_RE = /<path d="M11 28V12h3\.4v12\.7H22V28H11z" fill="#051014"\/>\s*<circle cx="27" cy="14" r="2\.5" fill="#051014"\/>/g;
const LOGO_S = '<path d="' + S_40 + '" fill="none" stroke="#051014" stroke-width="3.4" stroke-linecap="round"/>';
const FAV_RE = /<path d='M9 22V10h3l4 7 4-7h3v12h-3v-7l-3 5h-2l-3-5v7z' fill='%23051014'\/>/g;
const FAV_S = "<path d='" + S_FAV + "' fill='none' stroke='%23051014' stroke-width='2.8' stroke-linecap='round'/>";
const FAVICON_HREF = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='%2300d9a3'/>" + FAV_S + '</svg>';
const LOGO_SVG = '<svg class="brand-logo" viewBox="0 0 40 40" width="32" height="32" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#00d9a3"/><stop offset="100%" stop-color="#0099ff"/></linearGradient></defs><rect x="2" y="2" width="36" height="36" rx="10" fill="url(#lg)"/>' + LOGO_S + '</svg>';

function general(txt) {
  return txt
    .replace(/Lumen<span[^>]*>Capital<\/span>/g, 'Senda')
    .replace(/Lumen Capital/g, 'Senda')
    .replace(/LumenCapital/g, 'Senda')
    .replace(LOGO_L_RE, LOGO_S)
    .replace(FAV_RE, FAV_S);
}

// Aplica una lista de {de, con, nombre} sobre txt (primera coincidencia). Devuelve {txt, faltan}.
function aplicar(txt, lista) {
  const faltan = [];
  let r = txt;
  for (const x of lista) {
    const i = r.indexOf(x.de);
    if (i === -1) { faltan.push(x.nombre || x.de.slice(0, 60)); continue; }
    r = r.slice(0, i) + x.con + r.slice(i + x.de.length);
  }
  return { txt: r, faltan };
}
const conMarca = (rel, txt) => (/\.html$/.test(rel) ? txt + '\n<!-- ' + MARCA + ' -->\n' : /\.css$/.test(rel) ? txt + '\n/* ' + MARCA + ' */\n' : txt + '\n// ' + MARCA + '\n');

// ---------- 1. Lectura y cambio de nombre/logotipo en todos los archivos visibles ----------
const objetivos = ['server.js', 'mailer.js'];
if (existe('public')) {
  for (const f of fs.readdirSync(path.join(RAIZ, 'public'))) {
    if (/\.bak/.test(f)) continue;
    if (!/\.(html|js|css)$/.test(f)) continue;
    objetivos.push('public/' + f);
  }
}
const textos = {};
for (const rel of objetivos) { if (existe(rel)) textos[rel] = leer(rel); }
const originales = Object.assign({}, textos);
for (const rel of Object.keys(textos)) textos[rel] = general(textos[rel]);

// ---------- 2. Grupo "términos": server.js + public/auth.js + public/login.html ----------
function grupoTerminos() {
  const archivos = ['server.js', 'public/auth.js', 'public/login.html'];
  for (const a of archivos) if (!(a in textos)) { informe.omitidos.push('Términos y registro de aceptación: falta ' + a); return; }
  if (archivos.some((a) => textos[a].includes(MARCA))) { informe.sinCambios.push('Términos y registro de aceptación (ya aplicado)'); return; }

  const server = aplicar(textos['server.js'], [
    { nombre: 'server: pool', de: "const pool = new Pool({ connectionString: process.env.DATABASE_URL });",
      con: [
        "const pool = new Pool({ connectionString: process.env.DATABASE_URL });",
        "",
        "// SENDA: registro de aceptación de Términos y Condiciones",
        "const TERMINOS_VERSION = '" + VERSION + "';",
        "pool.query(`CREATE TABLE IF NOT EXISTS terminos_aceptados (",
        "  id BIGSERIAL PRIMARY KEY,",
        "  usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,",
        "  version TEXT NOT NULL,",
        "  aceptado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),",
        "  origen TEXT NOT NULL,",
        "  UNIQUE (usuario_id, version)",
        ")`)",
        "  .then(() => pool.query(`ALTER TABLE registros_pendientes ADD COLUMN IF NOT EXISTS terminos_version TEXT, ADD COLUMN IF NOT EXISTS terminos_aceptados_en TIMESTAMPTZ`))",
        "  .catch((e) => console.error('Términos (esquema):', e.message));"
      ].join('\n') },
    { nombre: 'server: register body', de: "const { usuario, correo, password } = req.body || {};",
      con: "const { usuario, correo, password, aceptaTerminos } = req.body || {};\n  if (aceptaTerminos !== true) return res.status(400).json({ error: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad.' });" },
    { nombre: 'server: insert columnas', de: "INSERT INTO registros_pendientes(correo, usuario, password_hash, codigo_hash, intentos, expira_en, creado_en)",
      con: "INSERT INTO registros_pendientes(correo, usuario, password_hash, codigo_hash, intentos, expira_en, creado_en, terminos_version, terminos_aceptados_en)" },
    { nombre: 'server: insert valores', de: "VALUES($1,$2,$3,$4,0, NOW() + ($5 || ' minutes')::interval, NOW())",
      con: "VALUES($1,$2,$3,$4,0, NOW() + ($5 || ' minutes')::interval, NOW(), $6, NOW())" },
    { nombre: 'server: on conflict', de: "codigo_hash=EXCLUDED.codigo_hash, intentos=0, expira_en=EXCLUDED.expira_en, creado_en=NOW()",
      con: "codigo_hash=EXCLUDED.codigo_hash, intentos=0, expira_en=EXCLUDED.expira_en, creado_en=NOW(),\n       terminos_version=EXCLUDED.terminos_version, terminos_aceptados_en=EXCLUDED.terminos_aceptados_en" },
    { nombre: 'server: parámetros', de: "[correo, usuario, hash, hashCode(codigo), String(CODE_TTL_MIN)]);",
      con: "[correo, usuario, hash, hashCode(codigo), String(CODE_TTL_MIN), TERMINOS_VERSION]);" },
    { nombre: 'server: verify-email', de: "user = ins.rows[0];",
      con: "user = ins.rows[0];\n    await client.query(`INSERT INTO terminos_aceptados(usuario_id, version, aceptado_en, origen) VALUES($1,$2,COALESCE($3, NOW()),'registro') ON CONFLICT (usuario_id, version) DO NOTHING`,\n      [user.id, p.terminos_version || TERMINOS_VERSION, p.terminos_aceptados_en || null]);" },
    { nombre: 'server: login body', de: "const { identificador, password } = req.body || {};",
      con: "const { identificador, password, aceptaTerminos } = req.body || {};\n  if (aceptaTerminos !== true) return res.status(400).json({ error: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad.' });" },
    { nombre: 'server: login sesión', de: "setSession(req, res, u);",
      con: "await pool.query(`INSERT INTO terminos_aceptados(usuario_id, version, origen) VALUES($1,$2,'login') ON CONFLICT (usuario_id, version) DO NOTHING`, [u.id, TERMINOS_VERSION]);\n  setSession(req, res, u);" },
    { nombre: 'server: limpieza', de: "await pool.query(`DELETE FROM registros_pendientes WHERE expira_en < NOW() - INTERVAL '1 hour'`);",
      con: "await pool.query(`DELETE FROM registros_pendientes WHERE expira_en < NOW() - INTERVAL '1 hour'`);\n    await pool.query(`DELETE FROM codigos_verificacion WHERE expira_en < NOW() - INTERVAL '24 hours'`);" }
  ]);
  const auth = aplicar(textos['public/auth.js'], [
    { nombre: 'auth: login validación', de: "if (!identificador || !password) return msg('Completa todos los campos.');",
      con: "if (!identificador || !password) return msg('Completa todos los campos.');\n    if (!$('l-terms').checked) return msg('Debes aceptar los Términos y Condiciones y la Política de Privacidad para continuar.');" },
    { nombre: 'auth: login api', de: "api('login', { identificador, password });",
      con: "api('login', { identificador, password, aceptaTerminos: true });" },
    { nombre: 'auth: registro validación', de: "if (password !== $('r-pw2').value) return msg('Las contraseñas no coinciden.');",
      con: "if (password !== $('r-pw2').value) return msg('Las contraseñas no coinciden.');\n    if (!$('r-terms').checked) return msg('Debes aceptar los Términos y Condiciones y la Política de Privacidad para crear la cuenta.');" },
    { nombre: 'auth: registro api', de: "api('register', { usuario, correo, password });",
      con: "api('register', { usuario, correo, password, aceptaTerminos: true });" }
  ]);
  const casilla = (id) => '<label class="terms"><input type="checkbox" id="' + id + '" /><span>He leído y acepto los <a href="/terminos.html" target="_blank" rel="noopener">Términos y Condiciones</a> y la <a href="/privacidad.html" target="_blank" rel="noopener">Política de Privacidad</a>.</span></label>\n        ';
  const login = aplicar(textos['public/login.html'], [
    { nombre: 'login: casilla de inicio de sesión', de: '<button class="btn" type="submit">Iniciar Sesión</button>', con: casilla('l-terms') + '<button class="btn" type="submit">Iniciar Sesión</button>' },
    { nombre: 'login: casilla de registro', de: '<button class="btn" type="submit">Crear cuenta</button>', con: casilla('r-terms') + '<button class="btn" type="submit">Crear cuenta</button>' },
    { nombre: 'login: css', de: '</head>', con: '  <link rel="stylesheet" href="senda-extra.css" />\n</head>' },
    { nombre: 'login: scripts', de: '<script src="auth.js"></script>', con: '<script src="auth.js"></script>\n  <script src="senda-a11y.js"></script>\n  <script src="senda-legal.js"></script>' }
  ]);
  const faltan = [].concat(server.faltan, auth.faltan, login.faltan);
  if (faltan.length) {
    informe.omitidos.push('Términos y registro de aceptación (server.js, auth.js, login.html NO se tocaron; no se encontró: ' + faltan.join(' | ') + ')');
    return;
  }
  textos['server.js'] = conMarca('server.js', server.txt);
  textos['public/auth.js'] = conMarca('public/auth.js', auth.txt);
  textos['public/login.html'] = conMarca('public/login.html', login.txt);
}
grupoTerminos();

// ---------- 3. Enlace de baja en los correos ----------
function grupoCorreo() {
  if (!('mailer.js' in textos)) { informe.omitidos.push('Correos: no existe mailer.js'); return; }
  if (textos['mailer.js'].includes(MARCA)) { informe.sinCambios.push('Correos (ya aplicado)'); return; }
  const r = aplicar(textos['mailer.js'], [
    { nombre: 'mailer: APP_URL', de: "const path = require('path');",
      con: "const path = require('path');\nconst APP_URL = (process.env.APP_URL || ('http://localhost:' + (process.env.PORT || 3000))).replace(/\\/$/, '');" },
    { nombre: 'mailer: pie html', de: "Senda &middot; Investigación y análisis, no asesoría financiera personalizada.",
      con: "Senda &middot; Investigación y análisis, no asesoría financiera personalizada.<br>\n      <a href=\"${APP_URL}/baja.html\" style=\"color:#41555b;text-decoration:underline\">Darme de baja o gestionar mis datos</a> &middot; <a href=\"${APP_URL}/privacidad.html\" style=\"color:#41555b;text-decoration:underline\">Privacidad</a>" },
    { nombre: 'mailer: cabecera', de: "subject: asunto,",
      con: "subject: asunto,\n    headers: { 'List-Unsubscribe': `<${APP_URL}/baja.html>` }," },
    { nombre: 'mailer: texto plano', de: "ignora este mensaje.\\n\\nSenda`",
      con: "ignora este mensaje.\\n\\nSenda\\n\\nBaja o gestión de tus datos: ${APP_URL}/baja.html`" }
  ]);
  if (r.faltan.length) { informe.omitidos.push('Correos (mailer.js sin enlace de baja; no se encontró: ' + r.faltan.join(' | ') + ')'); return; }
  textos['mailer.js'] = conMarca('mailer.js', r.txt);
}
grupoCorreo();

// ---------- 4. index.html: estilos y scripts nuevos ----------
function grupoIndex() {
  const rel = 'public/index.html';
  if (!(rel in textos)) { informe.omitidos.push('index.html no existe'); return; }
  if (textos[rel].includes(MARCA)) { informe.sinCambios.push('index.html (ya aplicado)'); return; }
  const r = aplicar(textos[rel], [
    { nombre: 'index: css', de: '</head>', con: '  <link rel="stylesheet" href="senda-extra.css">\n</head>' },
    { nombre: 'index: scripts', de: '<script src="navegacion-persistente.js"></script>',
      con: '<script src="navegacion-persistente.js"></script>\n  <script src="senda-a11y.js"></script>\n  <script src="senda-legal.js"></script>' }
  ]);
  if (r.faltan.length) { informe.omitidos.push('index.html sin accesibilidad/avisos legales; no se encontró: ' + r.faltan.join(' | ')); return; }
  textos[rel] = conMarca(rel, r.txt);
}
grupoIndex();

// ---------- 5. Escritura de archivos modificados ----------
for (const rel of Object.keys(textos)) {
  if (textos[rel] !== originales[rel]) escribir(rel, textos[rel]);
}

// ---------- 6. Archivos nuevos ----------
const CSS = `/* Senda: accesibilidad, avisos legales y etiquetas de IA */
:root { --text-faint: #7b8696; }
.tip-mark { color: #8a94a3; }
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, [tabindex]:focus-visible, summary:focus-visible {
  outline: 2px solid #5aa9ff !important; outline-offset: 2px;
}
main:focus { outline: none; }
.senda-skip { position: absolute; left: -9999px; top: 8px; }
.senda-skip:focus { left: 8px; z-index: 1000; background: #00d9a3; color: #051014; padding: 8px 14px; border-radius: 8px; font: 600 13px Inter, system-ui, sans-serif; text-decoration: none; }
.terms { display: flex; gap: 10px; align-items: flex-start; margin: 6px 0 14px; font-size: 13px; line-height: 1.45; color: #c4ccd8; cursor: pointer; text-align: left; }
.terms input { margin-top: 2px; width: 18px; height: 18px; flex: 0 0 auto; accent-color: #00d9a3; }
.terms a { color: #00d9a3; text-decoration: underline; }
.senda-cookies { position: fixed; left: 16px; right: 16px; bottom: 16px; z-index: 900; max-width: 780px; margin: 0 auto; background: #11161d; color: #e7ecf2; border: 1px solid #2a3441; border-radius: 14px; padding: 16px 18px; box-shadow: 0 8px 28px rgba(0,0,0,.45); display: flex; gap: 16px; align-items: center; justify-content: space-between; flex-wrap: wrap; font: 13px/1.5 Inter, system-ui, sans-serif; }
.senda-cookies p { margin: 0; flex: 1 1 320px; }
.senda-cookies a { color: #00d9a3; text-decoration: underline; }
.senda-cookies-acc { display: flex; gap: 14px; align-items: center; }
.senda-cookies-btn { background: #00d9a3; color: #051014; border: 0; border-radius: 999px; padding: 8px 18px; font: 600 13px Inter, system-ui, sans-serif; cursor: pointer; }
.senda-legal-links { display: flex; flex-wrap: wrap; gap: 6px 16px; justify-content: center; margin: 14px 0 6px; font-size: 12px; }
.senda-legal-links a, .senda-linklike { color: #8a94a3; text-decoration: underline; background: none; border: 0; padding: 0; font: inherit; cursor: pointer; }
.senda-legal-links a:hover, .senda-linklike:hover { color: #e7ecf2; }
.senda-ia-badge { display: block; margin: 0 0 10px; padding: 6px 10px; border-radius: 8px; background: rgba(90,169,255,.12); border: 1px solid rgba(90,169,255,.3); color: #5aa9ff; font-size: 12px; line-height: 1.4; }
.legal { max-width: 860px; margin: 24px auto; line-height: 1.65; }
.legal h1 { font-size: 26px; margin-bottom: 4px; }
.legal h2 { font-size: 17px; margin: 26px 0 8px; }
.legal p, .legal li { color: #c4ccd8; font-size: 14px; }
.legal a { color: #00d9a3; }
.legal table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 13px; }
.legal th, .legal td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid #1f2733; color: #c4ccd8; }
.legal th { color: #e7ecf2; font-weight: 600; }
.legal .aviso { background: rgba(255,181,71,.14); border: 1px solid rgba(255,181,71,.25); border-radius: 10px; padding: 10px 14px; color: #f1d49a; font-size: 13px; }
`;

const LEGAL_JS = `/* Senda: aviso de cookies y enlaces legales */
(function () {
  'use strict';
  var CLAVE = 'senda_aviso_cookies_v1';
  function leer() { try { return localStorage.getItem(CLAVE); } catch (e) { return null; } }
  function guardar() { try { localStorage.setItem(CLAVE, new Date().toISOString()); } catch (e) {} }
  function mostrarAviso() {
    if (document.getElementById('sendaCookies')) return;
    var b = document.createElement('div');
    b.id = 'sendaCookies';
    b.className = 'senda-cookies';
    b.setAttribute('role', 'region');
    b.setAttribute('aria-label', 'Aviso de cookies');
    b.innerHTML = '<p>Senda solo usa cookies esenciales para mantener tu sesión iniciada (duran hasta 8 horas). No usamos cookies de publicidad ni de análisis. Al cargar tipografías y gráficos, tu navegador se conecta con Google Fonts y jsDelivr. Más detalles en la <a href="/privacidad.html#cookies">Política de Privacidad</a>.</p>' +
      '<div class="senda-cookies-acc"><button type="button" class="senda-cookies-btn">Entendido</button></div>';
    document.body.appendChild(b);
    b.querySelector('button').addEventListener('click', function () { guardar(); b.remove(); });
  }
  function enlaces() {
    var destino = document.querySelector('.footer') || document.querySelector('.legal-foot') || document.querySelector('.auth-shell');
    if (!destino || destino.querySelector('.senda-legal-links')) return;
    var nav = document.createElement('nav');
    nav.className = 'senda-legal-links';
    nav.setAttribute('aria-label', 'Información legal');
    nav.innerHTML = '<a href="/privacidad.html">Privacidad</a><a href="/terminos.html">Términos y Condiciones</a><a href="/licencias.html">Licencias de código abierto</a><a href="/baja.html">Baja y gestión de datos</a><button type="button" class="senda-linklike">Aviso de cookies</button>';
    nav.querySelector('button').addEventListener('click', mostrarAviso);
    destino.appendChild(nav);
  }
  function iniciar() { enlaces(); if (!leer()) mostrarAviso(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
`;

const A11Y_JS = `/* Senda: accesibilidad (teclado, texto alternativo) y etiqueta de contenido con IA */
(function () {
  'use strict';
  var KB = 'data-senda-kb';
  var TEXTO_IA = 'Contenido generado con IA (Gemini). Puede contener errores: verifícalo antes de tomar decisiones.';
  var TAGS = { DIV: 1, SPAN: 1, LI: 1, TR: 1, TD: 1, ARTICLE: 1, SECTION: 1, P: 1, H3: 1, H4: 1, IMG: 1, SVG: 1 };
  function lista(sel, raiz) {
    var r = raiz || document;
    var a = Array.prototype.slice.call(r.querySelectorAll(sel));
    if (r.matches && r.matches(sel)) a.unshift(r);
    return a;
  }
  function saltar() {
    if (document.querySelector('.senda-skip')) return;
    var main = document.querySelector('main') || document.querySelector('[role=main]');
    if (!main) return;
    if (!main.id) main.id = 'senda-main';
    main.setAttribute('tabindex', '-1');
    var a = document.createElement('a');
    a.className = 'senda-skip';
    a.href = '#' + main.id;
    a.textContent = 'Saltar al contenido';
    a.addEventListener('click', function (e) { e.preventDefault(); main.focus(); main.scrollIntoView(); });
    document.body.insertBefore(a, document.body.firstChild);
  }
  function teclado(raiz) {
    lista('div,span,li,tr,td,article,section,p,h3,h4,img,svg', raiz).forEach(function (el) {
      if (!el.tagName || !TAGS[el.tagName.toUpperCase()] || el.hasAttribute(KB) || el.hasAttribute('tabindex')) return;
      if (el.closest('a,button,input,select,textarea,label,summary,[contenteditable],[' + KB + '],.senda-cookies')) return;
      if (getComputedStyle(el).cursor !== 'pointer') return;
      var p = el.parentElement;
      if (p && getComputedStyle(p).cursor === 'pointer') return;
      el.setAttribute('tabindex', '0');
      if (!el.getAttribute('role')) el.setAttribute('role', 'button');
      if (!el.getAttribute('aria-label') && !(el.textContent || '').trim()) el.setAttribute('aria-label', el.getAttribute('title') || 'Acción');
      el.setAttribute(KB, '1');
    });
  }
  function ayudas(raiz) {
    lista('[data-tip]', raiz).forEach(function (el) {
      if (el.hasAttribute('data-senda-tip')) return;
      el.setAttribute('data-senda-tip', '1');
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      el.setAttribute('aria-description', el.getAttribute('data-tip'));
      function disparar(tipos) {
        var r = el.getBoundingClientRect();
        tipos.forEach(function (t) {
          el.dispatchEvent(new MouseEvent(t, { bubbles: t === 'mouseover' || t === 'mouseout', clientX: r.left + r.width / 2, clientY: r.bottom }));
        });
      }
      el.addEventListener('focus', function () { disparar(['mouseover', 'mouseenter']); });
      el.addEventListener('blur', function () { disparar(['mouseout', 'mouseleave']); });
    });
  }
  function imagenes(raiz) {
    lista('img', raiz).forEach(function (im) {
      if (im.hasAttribute('alt')) return;
      var t = (im.getAttribute('aria-label') || im.getAttribute('title') || '').trim();
      if (!t) {
        var c = im.closest('figure,li,a,button,div');
        var cercano = c ? (c.getAttribute('aria-label') || c.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60) : '';
        t = cercano ? 'Imagen de ' + cercano : 'Imagen ilustrativa';
      }
      im.setAttribute('alt', t);
    });
    lista('svg', raiz).forEach(function (s) {
      if (s.hasAttribute('aria-hidden') || s.hasAttribute('aria-label') || s.hasAttribute('role')) return;
      if (s.querySelector('title,text')) return;
      s.setAttribute('aria-hidden', 'true');
    });
    lista('canvas', raiz).forEach(function (c) {
      if (c.hasAttribute('aria-label')) return;
      var tarjeta = c.closest('.card,section');
      var h = tarjeta && tarjeta.querySelector('h2,h3');
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', 'Gráfica: ' + (h ? h.textContent.trim() : (c.id || 'datos financieros')));
    });
  }
  function etiquetasIA(raiz) {
    lista('#a1AnalisisIntegrado,.ac-ia,[data-senda-ia]', raiz).forEach(function (el) {
      if (el.querySelector(':scope > .senda-ia-badge')) return;
      if (/no disponible/i.test((el.textContent || '').slice(0, 80))) return;
      var b = document.createElement('p');
      b.className = 'senda-ia-badge';
      b.setAttribute('role', 'note');
      b.textContent = '✦ ' + TEXTO_IA;
      el.insertBefore(b, el.firstChild);
    });
  }
  function pestanas() {
    lista('.tabs .tab').forEach(function (t) { t.setAttribute('aria-selected', t.classList.contains('active') ? 'true' : 'false'); });
  }
  function procesar(raiz) { etiquetasIA(raiz); imagenes(raiz); ayudas(raiz); teclado(raiz); }

  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (t && t.hasAttribute && t.hasAttribute(KB) && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); t.click(); return; }
    if (t && t.classList && t.classList.contains('tab')) {
      var tabs = lista('.tabs .tab');
      var i = tabs.indexOf(t);
      var n = null;
      if (i < 0) return;
      if (e.key === 'ArrowRight') n = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') n = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') n = tabs[0];
      else if (e.key === 'End') n = tabs[tabs.length - 1];
      if (n) { e.preventDefault(); n.focus(); n.click(); }
    }
  });

  var cola = [], tmr = null, ultimoBarrido = 0;
  new MutationObserver(function (ms) {
    ms.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) cola.push(n); }); });
    if (tmr) return;
    tmr = setTimeout(function () {
      tmr = null;
      var l = cola; cola = [];
      l.forEach(function (n) { if (n.isConnected) procesar(n); });
    }, 250);
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener('click', function () {
    setTimeout(pestanas, 60);
    var ahora = Date.now();
    if (ahora - ultimoBarrido < 1500) return;
    ultimoBarrido = ahora;
    setTimeout(function () { teclado(document.body); }, 400);
  });

  function iniciar() { saltar(); procesar(document.body); pestanas(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
`;

function pagina(titulo, desc, cuerpo) {
  return '<!DOCTYPE html>\n<html lang="es">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>' + esc(titulo) + ' · Senda</title>\n  <meta name="description" content="' + esc(desc) + '" />\n' +
    '  <link rel="preconnect" href="https://fonts.googleapis.com">\n  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
    '  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n' +
    '  <link rel="stylesheet" href="styles.css" />\n  <link rel="stylesheet" href="senda-extra.css" />\n' +
    '  <link rel="icon" type="image/svg+xml" href="' + FAVICON_HREF + '">\n</head>\n<body>\n' +
    '  <header class="topbar"><div class="container topbar-inner"><a class="brand" href="/" aria-label="Senda, volver al inicio">' + LOGO_SVG + '<div class="brand-text"><div class="brand-name">Senda</div></div></a></div></header>\n' +
    '  <main class="container" id="senda-main">\n    <article class="card legal">\n' + cuerpo + '\n    </article>\n    <div class="legal-foot"></div>\n  </main>\n' +
    '  <script src="senda-a11y.js"></script>\n  <script src="senda-legal.js"></script>\n</body>\n</html>\n';
}
const tabla = (cab, filas) => '<table><thead><tr>' + cab.map((c) => '<th scope="col">' + c + '</th>').join('') + '</tr></thead><tbody>' +
  filas.map((f) => '<tr>' + f.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
const correo = '<a href="mailto:' + esc(CONTACTO) + '">' + esc(CONTACTO) + '</a>';
const REVISION = '<p class="aviso">Documento elaborado para un proyecto académico (Trabajo Especial de Grado). Antes de un uso comercial o público, debe ser revisado por un profesional del derecho de tu jurisdicción.</p>';

const PRIVACIDAD = pagina('Política de Privacidad', 'Cómo trata Senda tus datos personales.',
  '<h1>Política de Privacidad</h1>\n<p>Última actualización: ' + FECHA + ' (versión ' + VERSION + ').</p>\n' + REVISION + '\n' +
  '<h2>1. Quién es el responsable</h2>\n<p>Senda es una herramienta de análisis y validación de portafolios desarrollada como proyecto académico. Para cualquier consulta sobre tus datos escribe a ' + correo + '.</p>\n' +
  '<h2>2. Qué datos tratamos y para qué</h2>\n' + tabla(['Dato', 'Para qué se usa'], [
    ['Usuario y correo electrónico', 'Crear y proteger tu cuenta, enviarte códigos de verificación y de recuperación.'],
    ['Contraseña (solo se guarda un hash cifrado con bcrypt)', 'Iniciar sesión. Nunca se almacena en texto legible.'],
    ['Códigos de verificación (solo su hash)', 'Confirmar tu correo y recuperar tu contraseña.'],
    ['Último acceso, intentos fallidos y bloqueo temporal', 'Seguridad de la cuenta.'],
    ['Portafolios, posiciones y análisis que guardas', 'Prestar el servicio de análisis de portafolio.'],
    ['Aceptación de Términos (versión, fecha y hora, origen)', 'Dejar constancia de qué versión aceptaste y cuándo.']]) +
  '\n<h2 id="conservacion">3. Cuánto tiempo guardamos los datos</h2>\n' + tabla(['Dato', 'Plazo de conservación'], [
    ['Registro pendiente (sin verificar el correo)', 'Hasta 1 hora después de que venza el código (el código dura 10 minutos), o hasta que verifiques el correo.'],
    ['Códigos de verificación y recuperación', 'Duran 10 minutos; los vencidos se eliminan a las 24 horas.'],
    ['Cuenta, portafolios, posiciones y registro de aceptación de Términos', 'Mientras tu cuenta exista.'],
    ['Resultados de análisis en caché', 'Por lo general hasta 24 horas, mientras tu cuenta exista.'],
    ['Cookies de sesión', 'Hasta 8 horas.'],
    ['Datos tras pedir la eliminación de tu cuenta', 'Se borran en un máximo de 30 días desde tu solicitud.']]) +
  '\n<h2>4. Con quién se comparten datos</h2>\n<p>No vendemos tus datos. Para funcionar usamos proveedores externos:</p>\n<ul>\n' +
  '<li><strong>Proveedor de correo (SMTP):</strong> recibe tu correo para enviar códigos.</li>\n' +
  '<li><strong>Finnhub y Alpha Vantage:</strong> datos de mercado. Se consultan símbolos de activos, no tus credenciales.</li>\n' +
  '<li><strong>Google (Gemini):</strong> genera explicaciones con IA a partir de datos del activo o del portafolio analizado. No se envían tu contraseña ni tus códigos.</li>\n' +
  '<li><strong>Google Fonts y jsDelivr:</strong> tu navegador las descarga directamente, por lo que esos servicios pueden ver tu dirección IP.</li>\n</ul>\n' +
  '<h2 id="cookies">5. Cookies</h2>\n<p>Usamos solo cookies esenciales: <code>lumen_session</code> y <code>lumen_accounts</code> (mantienen tu sesión y las cuentas abiertas en este dispositivo, hasta 8 horas). Guardamos en tu navegador (localStorage) la marca <code>senda_aviso_cookies_v1</code> para no repetir el aviso. No usamos cookies de publicidad ni de análisis. Puedes reabrir el aviso desde el enlace «Aviso de cookies» al pie de la página.</p>\n' +
  '<h2>6. Contenido generado con inteligencia artificial</h2>\n<p>Algunas explicaciones se generan con IA (Gemini) y se identifican con la etiqueta «Contenido generado con IA». Pueden contener errores, no son asesoría financiera personalizada y debes verificarlas antes de decidir.</p>\n' +
  '<h2>7. Tus derechos</h2>\n<p>Puedes pedir acceso, rectificación o eliminación de tus datos, y oponerte a su tratamiento, escribiendo a ' + correo + ' desde el correo con el que te registraste. Más información en la página de <a href="/baja.html">baja y gestión de datos</a>. Esto es coherente con el derecho de acceso y rectificación de datos personales reconocido en el artículo 28 de la Constitución de la República Bolivariana de Venezuela.</p>\n' +
  '<h2>8. Seguridad</h2>\n<p>Aplicamos medidas razonables: contraseñas con hash bcrypt, cookies HttpOnly, límite de intentos y bloqueo temporal. Ningún sistema es infalible.</p>\n' +
  '<h2>9. Menores de edad</h2>\n<p>Senda está dirigida a personas mayores de 18 años.</p>\n' +
  '<h2>10. Cambios</h2>\n<p>Si actualizamos esta política cambiaremos la versión y la fecha indicadas arriba.</p>');

const TERMINOS = pagina('Términos y Condiciones', 'Condiciones de uso de Senda.',
  '<h1>Términos y Condiciones</h1>\n<p>Última actualización: ' + FECHA + ' (versión ' + VERSION + ').</p>\n' + REVISION + '\n' +
  '<h2>1. Qué es Senda</h2>\n<p>Senda es una herramienta educativa de investigación y análisis de portafolios de inversión. <strong>No es asesoría financiera personalizada</strong>, no ejecuta operaciones ni administra dinero.</p>\n' +
  '<h2>2. Tu cuenta</h2>\n<p>Debes ser mayor de 18 años, dar datos veraces y mantener la confidencialidad de tu contraseña. Eres responsable de la actividad realizada con tu cuenta.</p>\n' +
  '<h2>3. Uso aceptable</h2>\n<p>No uses Senda para actividades ilícitas, para intentar vulnerar su seguridad ni para sobrecargar el servicio de forma deliberada.</p>\n' +
  '<h2>4. Datos de mercado y contenido con IA</h2>\n<p>Los datos provienen de terceros y pueden tener retrasos o errores. Las explicaciones generadas con IA pueden ser inexactas. Valida siempre las cifras con fuentes oficiales o con tu corredor antes de operar.</p>\n' +
  '<h2>5. Limitación de responsabilidad</h2>\n<p>En la medida permitida por la ley, Senda y sus autores no responden por pérdidas derivadas de decisiones de inversión tomadas con base en la información mostrada.</p>\n' +
  '<h2>6. Propiedad intelectual y software libre</h2>\n<p>El software de terceros que usa Senda mantiene sus licencias; consúltalas en <a href="/licencias.html">Licencias de código abierto</a>.</p>\n' +
  '<h2>7. Registro de aceptación</h2>\n<p>Al marcar la casilla de aceptación guardamos tu identificador de usuario, la versión de estos Términos, la fecha y hora y si la aceptación ocurrió al registrarte o al iniciar sesión.</p>\n' +
  '<h2>8. Cambios y terminación</h2>\n<p>Podemos actualizar estos Términos cambiando su versión. Puedes dejar de usar Senda y pedir la eliminación de tu cuenta en cualquier momento (ver <a href="/baja.html">baja y gestión de datos</a>).</p>\n' +
  '<h2>9. Contacto</h2>\n<p>' + correo + '</p>');

const BAJA = pagina('Baja y gestión de datos', 'Cómo darte de baja y gestionar tus datos en Senda.',
  '<h1>Baja y gestión de datos</h1>\n<p>Senda solo envía correos necesarios para el servicio (códigos de verificación y de recuperación de contraseña). No enviamos correos de publicidad.</p>\n' +
  '<h2>Dejar de recibir correos</h2>\n<p>No recibirás más mensajes si no solicitas nuevos códigos. Si quieres que dejemos de escribirte y eliminemos tu cuenta, usa el siguiente enlace.</p>\n' +
  '<p><a href="mailto:' + esc(CONTACTO) + '?subject=Baja%20de%20Senda&amp;body=Solicito%20la%20baja%20y%20la%20eliminaci%C3%B3n%20de%20mis%20datos.">Solicitar baja y eliminación de datos</a></p>\n' +
  '<h2>Cómo funciona</h2>\n<ol>\n<li>Escribe desde el correo con el que te registraste (para comprobar que eres tú).</li>\n<li>Eliminamos tu cuenta, portafolios, posiciones y registro de aceptación en un máximo de 30 días.</li>\n<li>Te confirmamos por correo.</li>\n</ol>\n' +
  '<p>También puedes pedir acceso o rectificación de tus datos. Consulta la <a href="/privacidad.html#conservacion">Política de Privacidad</a>.</p>');

function paquetes() {
  const base = path.join(RAIZ, 'node_modules');
  const res = [];
  if (!fs.existsSync(base)) { informe.avisos.push('No existe node_modules: ejecuta npm install y vuelve a correr este script para generar la lista de licencias.'); return res; }
  for (const n of fs.readdirSync(base)) {
    if (n.startsWith('.')) continue;
    const dirs = n.startsWith('@') ? fs.readdirSync(path.join(base, n)).map((s) => path.join(base, n, s)) : [path.join(base, n)];
    for (const d of dirs) {
      const pj = path.join(d, 'package.json');
      if (!fs.existsSync(pj)) continue;
      try {
        const j = JSON.parse(fs.readFileSync(pj, 'utf8'));
        let lic = j.license;
        if (lic && typeof lic === 'object') lic = lic.type;
        if (!lic && Array.isArray(j.licenses)) lic = j.licenses.map((x) => x.type).join(' OR ');
        const arch = fs.readdirSync(d).find((f) => /^(licen[sc]e|copying|notice)(\.|$)/i.test(f));
        res.push({ nombre: j.name || path.basename(d), version: j.version || '', licencia: lic || 'No declarada', texto: arch ? fs.readFileSync(path.join(d, arch), 'utf8') : '' });
      } catch (e) { /* paquete ilegible: se omite */ }
    }
  }
  return res.sort((a, b) => a.nombre.localeCompare(b.nombre));
}
const pkgs = paquetes();
const permisivas = /(MIT|ISC|BSD|Apache|0BSD|BlueOak|CC0|Unlicense|Python|Zlib)/i;
for (const p of pkgs) {
  if (!permisivas.test(p.licencia)) informe.avisos.push('Revisar licencia de ' + p.nombre + '@' + p.version + ': ' + p.licencia);
}
const externos = [
  ['Chart.js 4.4.1 (se carga desde jsDelivr)', 'MIT', 'https://github.com/chartjs/Chart.js/blob/master/LICENSE.md'],
  ['Inter (Google Fonts)', 'SIL Open Font License 1.1', 'https://openfontlicense.org/'],
  ['JetBrains Mono (Google Fonts)', 'SIL Open Font License 1.1', 'https://openfontlicense.org/']
];
const LICENCIAS = pagina('Licencias de código abierto', 'Software libre utilizado por Senda y sus licencias.',
  '<h1>Licencias de código abierto</h1>\n<p>Senda usa software libre de terceros. Se agradece a sus autores y se respetan sus licencias. El texto completo de cada licencia está en el <a href="/THIRD_PARTY_LICENSES.txt">archivo de avisos de terceros</a>.</p>\n' +
  '<h2>Recursos cargados desde Internet</h2>\n' + tabla(['Componente', 'Licencia', 'Más información'], externos.map((x) => [esc(x[0]), esc(x[1]), '<a href="' + esc(x[2]) + '" target="_blank" rel="noopener">Ver licencia</a>'])) +
  '\n<h2>Paquetes de Node.js instalados (' + pkgs.length + ')</h2>\n' + (pkgs.length ? tabla(['Paquete', 'Versión', 'Licencia'], pkgs.map((p) => [esc(p.nombre), esc(p.version), esc(p.licencia)])) : '<p>Lista no disponible: vuelve a ejecutar el script después de <code>npm install</code>.</p>'));

const AVISOS_TXT = 'AVISOS DE SOFTWARE DE TERCEROS - Senda\nGenerado el ' + FECHA + '\n\n' +
  externos.map((x) => '* ' + x[0] + ' - ' + x[1] + ' - ' + x[2]).join('\n') + '\n\n' +
  pkgs.map((p) => '='.repeat(72) + '\n' + p.nombre + '@' + p.version + '  (' + p.licencia + ')\n' + '='.repeat(72) + '\n' + (p.texto || '(El paquete no incluye archivo de licencia; consulta su repositorio.)') + '\n').join('\n');

const nuevos = {
  'public/senda-extra.css': CSS,
  'public/senda-legal.js': LEGAL_JS,
  'public/senda-a11y.js': A11Y_JS,
  'public/privacidad.html': PRIVACIDAD,
  'public/terminos.html': TERMINOS,
  'public/baja.html': BAJA,
  'public/licencias.html': LICENCIAS,
  'public/THIRD_PARTY_LICENSES.txt': AVISOS_TXT
};
for (const rel of Object.keys(nuevos)) {
  if (existe(rel) && leer(rel) === nuevos[rel]) { informe.sinCambios.push(rel); continue; }
  escribir(rel, nuevos[rel]);
}
if (existe('assets') || true) {
  const png = Buffer.from(LOGO_PNG_B64, 'base64');
  const rel = 'assets/logo.png';
  if (!existe(rel) || !fs.readFileSync(path.join(RAIZ, rel)).equals(png)) escribir(rel, png, true); else informe.sinCambios.push(rel);
}
if (existe('.gitignore')) {
  const g = leer('.gitignore');
  if (!/respaldo-senda/.test(g)) { respaldar('.gitignore'); fs.writeFileSync(path.join(RAIZ, '.gitignore'), g.replace(/\s*$/, '\n') + 'respaldo-senda/\n'); informe.escritos.push('.gitignore'); }
}

console.log('\n=== Senda: resultado ===');
console.log('Escritos (' + informe.escritos.length + '):\n  ' + (informe.escritos.join('\n  ') || '-'));
if (informe.sinCambios.length) console.log('Sin cambios:\n  ' + informe.sinCambios.join('\n  '));
if (informe.omitidos.length) console.log('\nOMITIDOS (revísalos):\n  ' + informe.omitidos.join('\n  '));
if (informe.avisos.length) console.log('\nAvisos:\n  ' + informe.avisos.join('\n  '));
console.log('\nRespaldos en: respaldo-senda/');
console.log('Reinicia el servidor (Ctrl + C y npm start).\n');
