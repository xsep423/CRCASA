// FACTURACIÓN: lista de facturas emitidas y FACTURA GLOBAL de las ventas al público en general.
//
// Cómo funciona en la vida real (regla 2.7.1.21 de la RMF y guía de llenado del CFDI global):
//  - Al cliente que pide factura se le hace su CFDI con sus datos (ventas.controller).
//  - Todas las demás ventas (las que no se facturaron por separado) se juntan en UN CFDI global por día,
//    semana o mes, a nombre de "PUBLICO EN GENERAL" (RFC XAXX010101000), y se timbra a más tardar
//    24 horas después de que cierra el periodo.
//  - Una venta que ya está en una global no se puede facturar sola: hay que cancelar la global con el
//    motivo 04 y volver a emitirla sin esa venta.
// Igual que el resto del timbrado, aquí se usa el ambiente de PRUEBAS del PAC: no tiene validez fiscal.
const pool = require('../config/db');
const { HttpError, redondear } = require('../utils/http');
const { pid } = require('../middleware/auth');
const { siguienteFolio, bitacora } = require('../services/registro');
const pac = require('../services/facturama');
const sat = require('../services/sat');
const { emisorDe } = require('./ventas.controller');

const TZ = process.env.TZ_REPORTES || 'America/Tijuana';
const hoyLocal = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const iso = (d) => d.toISOString().slice(0, 10);

// Días que cubre el periodo según la periodicidad, dentro del mes de la fecha (el CFDI global lleva un solo mes)
function periodo(periodicidad, fecha) {
  if (!sat.PERIODICIDADES[periodicidad]) throw new HttpError(400, 'Periodicidad inválida: 01 diaria, 02 semanal, 03 quincenal o 04 mensual');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) throw new HttpError(400, 'Fecha inválida');
  const d = new Date(`${fecha}T00:00:00Z`);
  const inicioMes = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const finMes = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  let desde = d;
  let hasta = d;
  if (periodicidad === '02') { // semana de lunes a domingo
    const dia = (d.getUTCDay() + 6) % 7;
    desde = new Date(d.getTime() - dia * 864e5);
    hasta = new Date(desde.getTime() + 6 * 864e5);
  } else if (periodicidad === '03') {
    desde = d.getUTCDate() <= 15 ? inicioMes : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 16));
    hasta = d.getUTCDate() <= 15 ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 15)) : finMes;
  } else if (periodicidad === '04') {
    desde = inicioMes;
    hasta = finMes;
  }
  if (desde < inicioMes) desde = inicioMes;
  if (hasta > finMes) hasta = finMes;
  // Límite para timbrar: 24 horas después del cierre del periodo (el día siguiente)
  const limite = new Date(hasta.getTime() + 864e5);
  return {
    periodicidad, desde: iso(desde), hasta: iso(hasta), limite: iso(limite),
    meses: String(d.getUTCMonth() + 1).padStart(2, '0'), anio: d.getUTCFullYear(),
  };
}

// Ventas del periodo que no tienen factura propia ni están ya en una global vigente
async function ventasSinFactura(conn, idPap, p, bloquear = false) {
  const [rows] = await conn.query(
    `SELECT v.id_venta, v.folio, v.fecha, v.total, v.metodo_pago, v.tipo_tarjeta, c.codigo AS codigo_cliente, c.nombre AS cliente
     FROM ventas v
     JOIN clientes c ON c.id_cliente = v.id_cliente
     LEFT JOIN solicitudes_factura sf ON sf.id_venta = v.id_venta
     LEFT JOIN facturas_globales fg ON fg.id_factura_global = v.id_factura_global AND fg.estado = 'timbrada'
     WHERE v.id_papeleria = ? AND v.estado <> 'cancelada' AND DATE(v.fecha) BETWEEN ? AND ?
       AND sf.id_solicitud IS NULL AND fg.id_factura_global IS NULL
     ORDER BY v.folio ${bloquear ? 'FOR UPDATE' : ''}`, [idPap, p.desde, p.hasta]);
  return rows;
}

// GET /api/facturas/global/previa?periodicidad=01&fecha=2026-11-27
async function previaGlobal(req, res) {
  const p = periodo(req.query.periodicidad || '01', req.query.fecha || hoyLocal());
  const ventas = await ventasSinFactura(pool, pid(req), p);
  const total = redondear(ventas.reduce((s, v) => s + Number(v.total), 0));
  const hoy = hoyLocal();
  res.json({
    ...p, ventas, total, num_ventas: ventas.length,
    periodo_cerrado: p.periodicidad === '01' ? p.hasta <= hoy : p.hasta < hoy,
    fuera_de_plazo: hoy > p.limite,
  });
}

// POST /api/facturas/global { periodicidad, fecha }
async function emitirGlobal(req, res) {
  const idPap = pid(req);
  const p = periodo(req.body.periodicidad, req.body.fecha);
  const hoy = hoyLocal();
  // La global se hace al cierre: un día ya se puede cerrar al terminar la jornada; semana y mes, hasta que terminan
  if (p.periodicidad === '01' ? p.hasta > hoy : p.hasta >= hoy) {
    throw new HttpError(409, `El periodo todavía no termina (cierra el ${p.hasta}); la factura global se emite al cierre`);
  }
  const emisor = await emisorDe(idPap);
  const r = await pool.transaccion(async (conn) => {
    const ventas = await ventasSinFactura(conn, idPap, p, true);
    if (!ventas.length) throw new HttpError(409, 'No hay ventas sin factura en ese periodo');
    const folio = await siguienteFolio(conn, idPap, 'global');
    const cfdi = pac.armarGlobal({ global: { ...p, folio }, ventas, emisor });
    // El total que se guarda es el del CFDI (suma de los conceptos con su IVA desglosado), que puede diferir por centavos
    const total = redondear(cfdi.Items.reduce((s, i) => s + i.Total, 0));
    const t = await pac.timbrar(cfdi);
    const [ins] = await conn.query(
      `INSERT INTO facturas_globales (id_papeleria, folio, periodicidad, desde, hasta, meses, anio, num_ventas, total, uuid, id_cfdi_pac, id_usuario)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [idPap, folio, p.periodicidad, p.desde, p.hasta, p.meses, p.anio, ventas.length, total, t.uuid, t.id, req.usuario.id]);
    await conn.query('UPDATE ventas SET id_factura_global = ? WHERE id_venta IN (?)', [ins.insertId, ventas.map((v) => v.id_venta)]);
    return { id: ins.insertId, folio, uuid: t.uuid, num: ventas.length, total };
  });
  await bitacora(req.usuario, 'Factura global de prueba', `G-${r.folio} · ${p.desde} a ${p.hasta} · ${r.num} ventas · UUID ${r.uuid}`);
  res.status(201).json({
    mensaje: `Factura global G-${r.folio} timbrada con ${r.num} ventas`, id_factura_global: r.id, folio: r.folio, uuid: r.uuid,
    fuera_de_plazo: hoy > p.limite,
  });
}

// GET /api/facturas/global
async function listarGlobales(req, res) {
  const [rows] = await pool.query(
    `SELECT fg.*, u.nombre AS emitio FROM facturas_globales fg JOIN usuarios u ON u.id_usuario = fg.id_usuario
     WHERE fg.id_papeleria = ? ORDER BY fg.id_factura_global DESC LIMIT 100`, [pid(req)]);
  res.json(rows.map((g) => ({ ...g, periodicidad_texto: sat.PERIODICIDADES[g.periodicidad] })));
}

async function globalDe(idPap, id) {
  const [rows] = await pool.query('SELECT * FROM facturas_globales WHERE id_factura_global = ? AND id_papeleria = ?', [id, idPap]);
  if (!rows.length) throw new HttpError(404, 'Factura global no encontrada');
  return rows[0];
}

// POST /api/facturas/global/:id/cancelar { motivo: '02' | '04' }
//  02: salió con errores (se vuelve a emitir)
//  04: un cliente pidió factura de una venta que estaba en la global; se cancela y se vuelve a emitir sin esa venta
// Las ventas quedan libres para facturarse solas o para entrar en una nueva global del mismo periodo.
async function cancelarGlobal(req, res) {
  const motivo = String(req.body.motivo || '');
  if (!['02', '04'].includes(motivo)) {
    throw new HttpError(400, 'Motivo inválido: 02 (emitida con errores) o 04 (operación nominativa relacionada en la factura global)');
  }
  const g = await globalDe(pid(req), req.params.id);
  if (g.estado !== 'timbrada') throw new HttpError(409, 'La factura global ya estaba cancelada');
  await pac.cancelar(g.id_cfdi_pac, motivo);
  await pool.transaccion(async (conn) => {
    await conn.query("UPDATE facturas_globales SET estado = 'cancelada', motivo_cancelacion = ?, fecha_cancelacion = NOW() WHERE id_factura_global = ?",
      [motivo, g.id_factura_global]);
    await conn.query('UPDATE ventas SET id_factura_global = NULL WHERE id_factura_global = ?', [g.id_factura_global]);
  });
  await bitacora(req.usuario, 'Cancelar factura global de prueba', `G-${g.folio} · UUID ${g.uuid} · motivo ${motivo}`);
  res.json({ mensaje: `Factura global G-${g.folio} cancelada. Sus ventas quedaron libres para volver a emitirla.` });
}

// GET /api/facturas/global/:id/pdf | /xml
async function archivoGlobal(req, res) {
  const { formato } = req.params;
  if (!['pdf', 'xml'].includes(formato)) throw new HttpError(400, 'Formato inválido');
  const g = await globalDe(pid(req), req.params.id);
  const buf = await pac.descargar(formato, g.id_cfdi_pac);
  res.set('Content-Type', formato === 'pdf' ? 'application/pdf' : 'application/xml');
  res.set('Content-Disposition', `attachment; filename="CFDI-global-prueba-G${g.folio}.${formato}"`);
  res.send(buf);
}

// GET /api/facturas?desde=&hasta= — facturas a clientes (solicitudes y CFDI individuales)
async function listar(req, res) {
  const params = [pid(req)];
  let sql = `SELECT sf.id_solicitud, sf.id_venta, v.folio, v.fecha AS fecha_venta, v.total, sf.rfc, sf.razon_social, sf.regimen_fiscal,
                    sf.codigo_postal, sf.uso_cfdi, sf.estado_cfdi, sf.uuid, sf.uuid_cancelado, sf.fecha_timbrado, sf.motivo_cancelacion,
                    sf.fecha_cancelacion, sf.mensaje_pac, c.codigo AS codigo_cliente
             FROM solicitudes_factura sf JOIN ventas v ON v.id_venta = sf.id_venta JOIN clientes c ON c.id_cliente = v.id_cliente
             WHERE v.id_papeleria = ?`;
  if (req.query.desde) { sql += ' AND DATE(v.fecha) >= ?'; params.push(req.query.desde); }
  if (req.query.hasta) { sql += ' AND DATE(v.fecha) <= ?'; params.push(req.query.hasta); }
  sql += ' ORDER BY sf.id_solicitud DESC LIMIT 300';
  const [rows] = await pool.query(sql, params);
  res.json(rows);
}

// GET /api/sat/catalogos — regímenes, usos de CFDI, motivos de cancelación... para los formularios
function catalogos(req, res) {
  res.json(sat.catalogos());
}

module.exports = { previaGlobal, emitirGlobal, listarGlobales, cancelarGlobal, archivoGlobal, listar, catalogos, periodo };
