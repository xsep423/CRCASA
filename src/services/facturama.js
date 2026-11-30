// TIMBRADO DE CFDI 4.0 EN MODO DE PRUEBAS con el PAC Facturama (API Multiemisor, ambiente sandbox).
// Los CFDI que se generan aquí NO tienen validez fiscal: sirven para demostrar el flujo completo
// venta -> solicitud de factura -> timbrado -> descarga de XML y PDF.
//
// Variables de entorno (se configuran en Vercel y en .env, nunca en el código):
//   FACTURAMA_USUARIO, FACTURAMA_PASSWORD  cuenta gratuita de sandbox (dev.facturama.mx)
//   FACTURAMA_URL                          por defecto https://apisandbox.facturama.mx
const { HttpError } = require('../utils/http');
const sat = require('./sat');

const SANDBOX = 'https://apisandbox.facturama.mx';

function config() {
  const usuario = process.env.FACTURAMA_USUARIO;
  const password = process.env.FACTURAMA_PASSWORD;
  if (!usuario || !password) {
    throw new HttpError(503, 'El timbrado de prueba no está configurado: faltan FACTURAMA_USUARIO y FACTURAMA_PASSWORD en el servidor');
  }
  const url = (process.env.FACTURAMA_URL || SANDBOX).replace(/\/$/, '');
  // Candado: este proyecto solo timbra en el ambiente de pruebas
  if (!/apisandbox\.facturama\.mx|localhost|127\.0\.0\.1/.test(url)) {
    throw new HttpError(503, 'Solo se permite el ambiente de pruebas (sandbox) del PAC');
  }
  return { url, auth: 'Basic ' + Buffer.from(`${usuario}:${password}`).toString('base64') };
}

// Junta en un texto los errores que regresa Facturama ({ Message, ModelState: { campo: [errores] } })
function mensajeError(data, status) {
  if (!data || typeof data !== 'object') return `El PAC respondió ${status}`;
  const partes = [];
  if (data.Message) partes.push(data.Message);
  for (const errores of Object.values(data.ModelState || {})) partes.push(...[].concat(errores));
  return partes.join(' · ').slice(0, 480) || `El PAC respondió ${status}`;
}

async function llamar(metodo, ruta, cuerpo) {
  const { url, auth } = config();
  let res;
  try {
    res = await fetch(url + ruta, {
      method: metodo,
      headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      signal: AbortSignal.timeout(25000),
    });
  } catch (e) {
    throw new HttpError(502, `No se pudo conectar con el PAC: ${e.message}`);
  }
  const texto = await res.text();
  let data = null;
  try { data = texto ? JSON.parse(texto) : null; } catch { data = texto; }
  if (!res.ok) throw new HttpError(502, mensajeError(data, res.status), { pac: true });
  return data;
}

const r2 = (n) => Math.round(n * 100) / 100;
const r6 = (n) => Math.round(n * 1e6) / 1e6;

// Impuesto de una partida: IVA trasladado 16 % sobre la base (importe menos descuento)
function conIva(item, base) {
  const iva = r2(base * 0.16);
  return { ...item, TaxObject: '02', Taxes: [{ Name: 'IVA', Rate: 0.16, Base: base, Total: iva, IsRetention: false }], Total: r2(base + iva) };
}

// Arma el CFDI de ingreso de UNA venta. Los precios de mostrador YA incluyen IVA, así que se desglosa:
// valor unitario = precio / 1.16. El descuento del cliente va en el atributo Descuento de cada concepto,
// como lo pide el Anexo 20, para que el cliente vea en su factura el precio de lista y su descuento.
function armarCfdi({ venta, solicitud, emisor }) {
  const pct = Number(venta.porcentaje_descuento) / 100;
  const items = venta.partidas.map((p) => {
    const cantidad = Number(p.cantidad);
    const precio = r6(Number(p.precio_unitario) / 1.16);
    const subtotal = r2(precio * cantidad);
    const descuento = r2(subtotal * pct);
    return conIva({
      ProductCode: p.clave_sat || '01010101',
      IdentificationNumber: p.codigo,
      Description: p.nombre,
      Unit: sat.UNIDADES[p.clave_unidad] || 'Pieza',
      UnitCode: p.clave_unidad || 'H87',
      UnitPrice: precio,
      Quantity: cantidad,
      Subtotal: subtotal,
      ...(descuento > 0 ? { Discount: descuento } : {}),
    }, r2(subtotal - descuento));
  });
  return {
    NameId: '1',
    CfdiType: 'I',
    Currency: 'MXN',
    Serie: 'V',
    Folio: String(venta.folio),
    PaymentForm: sat.formaPago(venta),
    PaymentMethod: 'PUE', // pagada en una sola exhibición en el mostrador
    ExpeditionPlace: emisor.cp,
    Exportation: '01',
    Observations: `Venta folio ${venta.folio} · CFDI de PRUEBA sin validez fiscal`,
    Issuer: { Rfc: emisor.rfc, Name: emisor.nombre, FiscalRegime: emisor.regimen },
    Receiver: {
      Rfc: solicitud.rfc,
      Name: solicitud.razon_social,
      CfdiUse: solicitud.uso_cfdi,
      FiscalRegime: solicitud.regimen_fiscal,
      TaxZipCode: solicitud.codigo_postal,
    },
    Items: items,
  };
}

// CFDI GLOBAL de las ventas al público en general (regla 2.7.1.21 de la RMF y guía de llenado del SAT):
// receptor genérico XAXX010101000 "PUBLICO EN GENERAL", régimen 616, uso S01, C.P. = lugar de expedición;
// un concepto por ticket con clave 01010101, unidad ACT, cantidad 1, descripción "Venta" y el folio del ticket.
// Forma de pago: la que liquidó la mayor parte del periodo.
function armarGlobal({ global, ventas, emisor }) {
  const porForma = {};
  for (const v of ventas) { const f = sat.formaPago(v); porForma[f] = (porForma[f] || 0) + Number(v.total); }
  const forma = Object.entries(porForma).sort((a, b) => b[1] - a[1])[0][0];
  return {
    NameId: '1',
    CfdiType: 'I',
    Currency: 'MXN',
    Serie: 'G',
    Folio: String(global.folio),
    PaymentForm: forma,
    PaymentMethod: 'PUE',
    ExpeditionPlace: emisor.cp,
    Exportation: '01',
    GlobalInformation: { Periodicity: global.periodicidad, Months: global.meses, Year: String(global.anio) },
    Observations: 'Factura global de PRUEBA sin validez fiscal',
    Issuer: { Rfc: emisor.rfc, Name: emisor.nombre, FiscalRegime: emisor.regimen },
    Receiver: { Rfc: sat.RFC_PUBLICO, Name: sat.NOMBRE_PUBLICO, CfdiUse: 'S01', FiscalRegime: '616', TaxZipCode: emisor.cp },
    Items: ventas.map((v) => {
      const base = r2(Number(v.total) / 1.16);
      return conIva({
        ProductCode: '01010101', IdentificationNumber: String(v.folio), Description: 'Venta',
        UnitCode: 'ACT', UnitPrice: base, Quantity: 1, Subtotal: base,
      }, base);
    }),
  };
}

async function timbrar(cfdi) {
  const r = await llamar('POST', '/api-lite/3/cfdis', cfdi);
  const uuid = (r && ((r.Complement && r.Complement.TaxStamp && r.Complement.TaxStamp.Uuid) || (r.TaxStamp && r.TaxStamp.Uuid))) || null;
  if (!r || !r.Id || !uuid) throw new HttpError(502, 'El PAC no regresó el folio fiscal (UUID)');
  return { id: r.Id, uuid, total: r.Total };
}

// Regresa el archivo (pdf o xml) como Buffer
async function descargar(formato, idPac) {
  const r = await llamar('GET', `/cfdi/${formato}/issuedLite/${encodeURIComponent(idPac)}`);
  if (!r || !r.Content) throw new HttpError(502, 'El PAC no regresó el archivo');
  return Buffer.from(r.Content, 'base64');
}

// Cancelación ante el SAT. motivo 01 requiere el UUID del CFDI que lo sustituye.
// Respuesta: canceled (cancelado), pending/requested (en espera de que el receptor acepte) o active (no se pudo).
async function cancelar(idPac, motivo, uuidSustituto) {
  const q = new URLSearchParams({ motive: motivo });
  if (motivo === '01') q.set('uuidReplacement', uuidSustituto);
  const r = await llamar('DELETE', `/api-lite/cfdis/${encodeURIComponent(idPac)}?${q}`);
  const estado = String((r && (r.Status || r.CancelationStatus)) || '').toLowerCase();
  if (estado === 'active') throw new HttpError(409, `El SAT no permitió cancelar: ${(r && r.Message) || 'el CFDI tiene documentos relacionados'}`);
  return { estado: estado === 'canceled' ? 'cancelada' : 'en_proceso', mensaje: r && r.Message };
}

// Envía el CFDI (PDF y XML) por correo desde Facturama. En la API Multiemisor el tipo es issuedLite.
// Facturama permite enviar el mismo CFDI hasta 5 veces cada 12 horas.
async function enviarCorreo(idPac, email, asunto, comentario) {
  const q = new URLSearchParams({ CfdiType: 'issuedLite', CfdiId: idPac, Email: email });
  if (asunto) q.set('Subject', asunto);
  if (comentario) q.set('Comments', comentario);
  const r = await llamar('POST', `/Cfdi?${q}`);
  if (r && r.success === false) throw new HttpError(502, `Facturama no envió el correo: ${r.msj || r.Message || 'sin detalle'}`);
  return r;
}

module.exports = { armarCfdi, armarGlobal, timbrar, descargar, cancelar, enviarCorreo };
