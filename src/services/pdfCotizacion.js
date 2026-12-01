// PDF de una cotización (o nota de venta) para descargar o mandar por correo.
// Mismo contenido que la versión imprimible de nota.html: encabezado de la papelería, cliente,
// productos, subtotal, descuento del cliente, total e IVA incluido.
const PDFDocument = require('pdfkit');

const AZUL = '#1F4E79';
const dinero = (n) => `$${Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fecha = (d) => new Date(d).toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Tijuana' });
// La vigencia es una fecha sin hora: se toma tal cual (AAAA-MM-DD) para que la zona horaria no la mueva un día
const fechaSola = (d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10).split('-').reverse().join('/');

function pdfCotizacion(cot, pap) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Cotización ${cot.folio}`, Author: pap.nombre } });
    const partes = [];
    doc.on('data', (b) => partes.push(b));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
    const izq = 50, ancho = doc.page.width - 100;

    // Encabezado
    doc.rect(izq, 40, ancho, 4).fill(AZUL);
    doc.fillColor(AZUL).font('Helvetica-Bold').fontSize(18).text(pap.nombre, izq, 56, { width: ancho * 0.62 });
    doc.fillColor('#555').font('Helvetica').fontSize(9)
      .text([pap.giro, pap.direccion, pap.telefono && `Tel. ${pap.telefono}`, pap.rfc && `RFC ${pap.rfc}`].filter(Boolean).join('\n'), { width: ancho * 0.62 });
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(16).text('Cotización', izq, 56, { width: ancho, align: 'right' });
    doc.font('Helvetica').fontSize(10).text(`Folio ${cot.folio}`, { width: ancho, align: 'right' })
      .text(`Fecha ${fecha(cot.fecha)}`, { width: ancho, align: 'right' });
    doc.y = Math.max(doc.y, 120) + 14;

    // Cliente y vigencia
    const y0 = doc.y;
    doc.roundedRect(izq, y0, ancho, 36, 4).fillAndStroke('#F2F6FA', '#C9D6E3');
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(10).text('Cliente: ', izq + 10, y0 + 13, { continued: true })
      .font('Helvetica').text(`${cot.codigo_cliente} · ${cot.cliente}`);
    doc.font('Helvetica-Bold').text(`Vigente hasta: ${fechaSola(cot.vigencia)}`, izq, y0 + 13, { width: ancho - 10, align: 'right' });
    doc.y = y0 + 50;

    // Tabla de productos
    const cols = [{ t: 'Código', w: 0.16 }, { t: 'Descripción', w: 0.44 }, { t: 'Cant.', w: 0.1, a: 'right' },
      { t: 'Precio', w: 0.14, a: 'right' }, { t: 'Importe', w: 0.16, a: 'right' }];
    const fila = (valores, { negrita = false, fondo = null, color = '#000' } = {}) => {
      if (doc.y > doc.page.height - 140) doc.addPage();
      const y = doc.y;
      if (fondo) doc.rect(izq, y, ancho, 20).fill(fondo);
      let x = izq;
      doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor(color);
      cols.forEach((c, i) => {
        doc.text(valores[i], x + 5, y + 6, { width: c.w * ancho - 10, align: c.a || 'left', lineBreak: false, ellipsis: true });
        x += c.w * ancho;
      });
      doc.y = y + 20;
    };
    fila(cols.map((c) => c.t), { negrita: true, fondo: AZUL, color: '#fff' });
    cot.partidas.forEach((p, k) => fila([p.codigo, p.nombre, String(p.cantidad), dinero(p.precio_unitario), dinero(p.importe)],
      { fondo: k % 2 ? '#F7F9FB' : null }));

    // Totales
    doc.moveDown(0.8);
    const tot = (etiqueta, valor, { grande = false, color = '#000' } = {}) => {
      const y = doc.y;
      doc.font(grande ? 'Helvetica-Bold' : 'Helvetica').fontSize(grande ? 13 : 10).fillColor(color)
        .text(etiqueta, izq + ancho * 0.55, y, { width: ancho * 0.25 })
        .text(valor, izq + ancho * 0.8, y, { width: ancho * 0.2, align: 'right' });
      doc.y = y + (grande ? 20 : 15);
    };
    tot('Subtotal', dinero(cot.subtotal));
    tot(`Descuento (${Number(cot.porcentaje_descuento)}%)`, `-${dinero(cot.descuento)}`, { color: '#B00020' });
    tot('Total', dinero(cot.total), { grande: true });
    tot('IVA 16 % incluido', dinero(cot.total - cot.total / 1.16), { color: '#666' });

    doc.moveDown(1.2);
    doc.font('Helvetica').fontSize(8.5).fillColor('#666').text(
      `Elaboró: ${cot.capturo}. Precios sujetos a existencia al momento de la compra. Esta cotización no aparta mercancía y no es un comprobante fiscal. Generado con el sistema CRCASA.`,
      izq, doc.y, { width: ancho });
    doc.end();
  });
}

module.exports = { pdfCotizacion, fechaSola };
