// Envío de correos (cotizaciones en PDF) por SMTP con nodemailer.
// Se configura con variables de entorno, nunca en el código:
//   SMTP_HOST, SMTP_PORT (465 = conexión segura), SMTP_USER, SMTP_PASS y, opcional, SMTP_FROM.
// Con Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, SMTP_USER=la cuenta y SMTP_PASS=una "contraseña de aplicación".
// En las pruebas automáticas SMTP_HOST=json: el correo se arma completo pero no sale a internet.
const nodemailer = require('nodemailer');
const { HttpError } = require('../utils/http');

const enviados = []; // solo en modo json (pruebas)

function configurado() {
  return process.env.SMTP_HOST === 'json' || Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function transporte() {
  if (process.env.SMTP_HOST === 'json') return nodemailer.createTransport({ jsonTransport: true });
  const puerto = Number(process.env.SMTP_PORT || 465);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: puerto,
    secure: puerto === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10000,
  });
}

const correoValido = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());

async function enviar({ para, asunto, texto, html, adjuntos = [], nombreRemitente }) {
  if (!configurado()) {
    throw new HttpError(503, 'El envío de correos no está configurado en el servidor (faltan SMTP_HOST, SMTP_USER y SMTP_PASS). Mientras, descarga el PDF y mándalo tú.');
  }
  if (!correoValido(para)) throw new HttpError(400, 'Correo del destinatario inválido');
  const remitente = process.env.SMTP_FROM || process.env.SMTP_USER || 'crcasa@localhost';
  try {
    const info = await transporte().sendMail({
      from: nombreRemitente ? `"${nombreRemitente.replace(/"/g, '')}" <${remitente}>` : remitente,
      to: String(para).trim(),
      subject: asunto,
      text: texto,
      html,
      attachments: adjuntos,
    });
    if (process.env.SMTP_HOST === 'json') enviados.push(JSON.parse(info.message));
    return info;
  } catch (e) {
    throw new HttpError(502, `No se pudo enviar el correo: ${e.message}`);
  }
}

module.exports = { enviar, configurado, correoValido, enviados };
