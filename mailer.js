const nodemailer = require('nodemailer');
const path = require('path');
const APP_URL = (process.env.APP_URL || ('http://localhost:' + (process.env.PORT || 3000))).replace(/\/$/, '');

const CODE_TTL_MIN = 10;
let transporter = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  const port = Number(process.env.SMTP_PORT || 465);
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port, secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

function emailHtml(proposito, codigo, usuario) {
  const esVerif = proposito === 'verificar_correo';
  const titulo = esVerif ? 'Verifica tu correo electrónico' : 'Restablece tu contraseña';
  const intro = esVerif
    ? 'Gracias por registrarte en Senda. Para activar tu cuenta, ingresa el siguiente código de verificación en la página:'
    : 'Recibimos una solicitud para restablecer la contraseña de tu cuenta. Ingresa el siguiente código en la página para continuar:';
  const saludo = usuario ? `Hola, ${usuario}:` : 'Hola:';
  const digitos = String(codigo).split('').map((d) =>
    `<td style="width:46px;height:58px;background:#f1f6f7;border:1px solid #d5e2e5;border-radius:10px;text-align:center;font-family:'Courier New',monospace;font-size:30px;font-weight:700;color:#051014">${d}</td><td style="width:8px"></td>`).join('');
  return `<!DOCTYPE html><html lang="es"><body style="margin:0;padding:0;background:#eef3f4">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f4;padding:32px 12px"><tr><td align="center">
  <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dbe5e8;font-family:Segoe UI,Helvetica,Arial,sans-serif">
    <tr><td style="background:#051014;padding:26px 32px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td><img src="cid:lumenlogo" width="44" height="44" alt="Senda" style="display:block;border:0"></td>
        <td style="padding-left:12px;color:#ffffff;font-size:20px;font-weight:700">Senda<div style="font-size:12px;font-weight:400;color:#8fa7ad">Validador de portafolio</div></td>
      </tr></table>
    </td></tr>
    <tr><td style="height:4px;background-color:#00d9a3;font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="padding:34px 32px 10px;color:#1c2b30">
      <div style="font-size:22px;font-weight:700;margin-bottom:14px">${titulo}</div>
      <p style="margin:0 0 10px;font-size:15px;line-height:1.6">${saludo}</p>
      <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#41555b">${intro}</p>
      <table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto 22px"><tr>${digitos}</tr></table>
      <p style="margin:0 0 6px;text-align:center;font-size:13px;color:#41555b">Este código vence en <strong>${CODE_TTL_MIN} minutos</strong> y solo puede usarse una vez.</p>
    </td></tr>
    <tr><td style="padding:10px 32px 30px">
      <div style="background:#f6fafb;border-left:3px solid #00d9a3;padding:12px 16px;font-size:13px;line-height:1.55;color:#41555b">
        <strong style="color:#1c2b30">Por tu seguridad:</strong> Nunca compartas este código con nadie. El equipo de Senda jamás te lo solicitará. Si no fuiste tú quien lo pidió, ignora este mensaje.
      </div>
    </td></tr>
    <tr><td style="background:#f6fafb;padding:20px 32px;border-top:1px solid #e3ecee;font-size:12px;line-height:1.6;color:#7a9096;text-align:center">
      Este es un mensaje automático, por favor no respondas a este correo.<br>
      Senda &middot; Investigación y análisis, no asesoría financiera personalizada.<br>
      <a href="${APP_URL}/baja.html" style="color:#41555b;text-decoration:underline">Darme de baja o gestionar mis datos</a> &middot; <a href="${APP_URL}/privacidad.html" style="color:#41555b;text-decoration:underline">Privacidad</a>
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

async function enviarCodigo(correo, proposito, codigo, usuario) {
  const esVerif = proposito === 'verificar_correo';
  const asunto = `Tu código de ${esVerif ? 'verificación' : 'recuperación'}: ${codigo}`;
  if (!transporter) { console.log(`\n[DEV] Código ${proposito} para ${correo}: ${codigo}\n`); return; }
  await transporter.sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to: correo,
    subject: asunto,
    headers: { 'List-Unsubscribe': `<${APP_URL}/baja.html>` },
    text: `${usuario ? 'Hola, ' + usuario + ':' : 'Hola:'}\n\nTu código de ${esVerif ? 'verificación' : 'recuperación'} es: ${codigo}\nVence en ${CODE_TTL_MIN} minutos. Si no lo solicitaste, ignora este mensaje.\n\nSenda\n\nBaja o gestión de tus datos: ${APP_URL}/baja.html`,
    html: emailHtml(proposito, codigo, usuario),
    attachments: [{ filename: 'logo.png', path: path.join(__dirname, 'assets', 'logo.png'), cid: 'lumenlogo' }]
  });
  console.log(`[MAIL] Código enviado a ${correo}`);
}

module.exports = { enviarCodigo, emailHtml };

// SENDA_V1
