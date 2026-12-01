// COTIZACIONES: propuesta de precio para un cliente. NUNCA mueve la existencia.
// Se puede editar (quitar/agregar productos) mientras esté vigente; al editarla se recalcula todo.
// Al convertirla en venta se valida existencia y apenas ahí se descuenta el inventario.
const pool = require('../config/db');
const { HttpError } = require('../utils/http');
const calc = require('../services/calculos');
const { registrarVenta } = require('./ventas.controller');
const { pid } = require('../middleware/auth');
const { siguienteFolio, bitacora } = require('../services/registro');
const { pdfCotizacion, fechaSola } = require('../services/pdfCotizacion');
const correo = require('../services/correo');

// Una cotización NUNCA se borra. Si pasa su fecha de vigencia sin convertirse en venta,
// queda como cancelada (con el motivo) y sigue apareciendo en el historial.
const VENCIDA = 'Venció su vigencia sin convertirse en venta';
const actualizarVencidas = (conn = pool) =>
  conn.query(
    "UPDATE cotizaciones SET estado = 'cancelada', motivo_cancelacion = ? WHERE estado = 'vigente' AND vigencia < CURDATE()",
    [VENCIDA]);

async function detalle(conn, idPap, id) {
  const [cab] = await conn.query(
    `SELECT co.*, c.codigo AS codigo_cliente, c.nombre AS cliente, c.email AS email_cliente, u.nombre AS capturo,
            v.id_venta, v.folio AS folio_venta
     FROM cotizaciones co
     JOIN clientes c ON c.id_cliente = co.id_cliente
     JOIN usuarios u ON u.id_usuario = co.id_usuario
     LEFT JOIN ventas v ON v.id_cotizacion = co.id_cotizacion
     WHERE co.id_cotizacion = ? AND co.id_papeleria = ?`, [id, idPap]);
  if (!cab.length) throw new HttpError(404, 'Cotización no encontrada');
  const [partidas] = await conn.query(
    `SELECT d.id_producto, p.codigo, p.nombre, d.cantidad, d.precio_unitario, d.importe, p.existencia
     FROM detalle_cotizacion d JOIN productos p ON p.id_producto = d.id_producto
     WHERE d.id_cotizacion = ? ORDER BY d.id_detalle`, [id]);
  return { ...cab[0], partidas };
}

// GET /api/cotizaciones?estado=&buscar=
async function listar(req, res) {
  await actualizarVencidas();
  const { estado, buscar } = req.query;
  let sql = `SELECT co.id_cotizacion, co.folio, co.fecha, co.vigencia, co.total, co.estado, co.motivo_cancelacion, co.porcentaje_descuento,
                    c.codigo AS codigo_cliente, c.nombre AS cliente, u.nombre AS capturo,
                    (SELECT COUNT(*) FROM detalle_cotizacion d WHERE d.id_cotizacion = co.id_cotizacion) AS productos
             FROM cotizaciones co
             JOIN clientes c ON c.id_cliente = co.id_cliente
             JOIN usuarios u ON u.id_usuario = co.id_usuario WHERE co.id_papeleria = ?`;
  const params = [pid(req)];
  if (estado) { sql += ' AND co.estado = ?'; params.push(estado); }
  if (buscar) { sql += ' AND (c.nombre LIKE ? OR c.codigo LIKE ? OR co.folio = ?)'; params.push(`%${buscar}%`, `${buscar}%`, Number(buscar) || 0); }
  sql += ' ORDER BY co.id_cotizacion DESC LIMIT 200';
  const [rows] = await pool.query(sql, params);
  res.json(rows);
}

// GET /api/cotizaciones/:id
async function obtener(req, res) {
  await actualizarVencidas();
  res.json(await detalle(pool, pid(req), req.params.id));
}

// Calcula partidas y totales SIN tocar existencia (no se valida stock en una cotización).
// preciosPrevios: al editar, los productos que ya estaban conservan el precio cotizado
// (la vigencia garantiza el precio); los productos nuevos toman el precio actual.
async function calcular(conn, body, cliente, preciosPrevios = new Map()) {
  const lineas = (await calc.armarPartidas(conn, cliente.id_papeleria, body.partidas)).map((l) => {
    if (!preciosPrevios.has(l.id_producto)) return l;
    const precio = Number(preciosPrevios.get(l.id_producto));
    return { ...l, precio_unitario: precio, importe: Math.round(precio * l.cantidad * 100) / 100 };
  });
  const pct = await calc.resolverDescuento(conn, cliente, body.porcentaje_descuento);
  return { lineas, t: calc.totales(lineas, pct) };
}

async function guardarPartidas(conn, idCotizacion, lineas) {
  await conn.query('DELETE FROM detalle_cotizacion WHERE id_cotizacion = ?', [idCotizacion]);
  await conn.query(
    'INSERT INTO detalle_cotizacion (id_cotizacion, id_producto, cantidad, precio_unitario, importe) VALUES ?',
    [lineas.map((l) => [idCotizacion, l.id_producto, l.cantidad, l.precio_unitario, l.importe])]);
}

// POST /api/cotizaciones  { id_cliente, partidas:[{id_producto,cantidad}], porcentaje_descuento?, notas? }
async function crear(req, res) {
  const id = await pool.transaccion(async (conn) => {
    const cliente = await calc.obtenerCliente(conn, pid(req), req.body.id_cliente);
    const { lineas, t } = await calcular(conn, req.body, cliente);
    const dias = await calc.leerConfig(conn, pid(req), 'dias_vigencia_cotizacion', 15);
    const folio = await siguienteFolio(conn, pid(req), 'cotizacion');
    const [r] = await conn.query(
      `INSERT INTO cotizaciones (id_papeleria, folio, id_cliente, id_usuario, vigencia, subtotal, porcentaje_descuento, descuento, total, notas)
       VALUES (?,?,?,?, DATE_ADD(CURDATE(), INTERVAL ? DAY), ?,?,?,?,?)`,
      [pid(req), folio, cliente.id_cliente, req.usuario.id, dias, t.subtotal, t.porcentaje_descuento, t.descuento, t.total, req.body.notas || null]);
    await guardarPartidas(conn, r.insertId, lineas);
    return r.insertId;
  });
  res.status(201).json({ mensaje: 'Cotización guardada', cotizacion: await detalle(pool, pid(req), id) });
}

async function vigenteParaEditar(conn, idPap, id) {
  await actualizarVencidas(conn);
  const [rows] = await conn.query('SELECT * FROM cotizaciones WHERE id_cotizacion = ? AND id_papeleria = ? FOR UPDATE', [id, idPap]);
  if (!rows.length) throw new HttpError(404, 'Cotización no encontrada');
  if (rows[0].estado !== 'vigente') throw new HttpError(409, `La cotización está ${rows[0].estado} y ya no se puede modificar`);
  return rows[0];
}

// PUT /api/cotizaciones/:id  — reemplaza las partidas (ej. de 10 productos quita 1) y recalcula
async function actualizar(req, res) {
  await pool.transaccion(async (conn) => {
    const cot = await vigenteParaEditar(conn, pid(req), req.params.id);
    const cliente = await calc.obtenerCliente(conn, pid(req), req.body.id_cliente || cot.id_cliente);
    const [previas] = await conn.query(
      'SELECT id_producto, precio_unitario FROM detalle_cotizacion WHERE id_cotizacion = ?', [cot.id_cotizacion]);
    const precios = new Map(previas.map((p) => [p.id_producto, p.precio_unitario]));
    const { lineas, t } = await calcular(conn, req.body, cliente, precios);
    await conn.query(
      `UPDATE cotizaciones SET id_cliente=?, subtotal=?, porcentaje_descuento=?, descuento=?, total=?, notas=?
       WHERE id_cotizacion = ?`,
      [cliente.id_cliente, t.subtotal, t.porcentaje_descuento, t.descuento, t.total, req.body.notas ?? cot.notas, cot.id_cotizacion]);
    await guardarPartidas(conn, cot.id_cotizacion, lineas);
  });
  res.json({ mensaje: 'Cotización actualizada', cotizacion: await detalle(pool, pid(req), req.params.id) });
}

// POST /api/cotizaciones/:id/cancelar  { motivo? } — no se borra, solo cambia de estado
async function cancelar(req, res) {
  await pool.transaccion(async (conn) => {
    const cot = await vigenteParaEditar(conn, pid(req), req.params.id);
    const motivo = String(req.body?.motivo || 'Cancelada por el capturista').slice(0, 120);
    await conn.query("UPDATE cotizaciones SET estado = 'cancelada', motivo_cancelacion = ? WHERE id_cotizacion = ?",
      [motivo, req.params.id]);
    await bitacora(req.usuario, 'Cancelar cotización', `Cotización ${cot.folio}: ${motivo}`, { conn });
  });
  res.json({ mensaje: 'Cotización cancelada' });
}

// POST /api/cotizaciones/:id/convertir  { metodo_pago, tipo_entrega }
// Respeta los precios y el descuento cotizados (la vigencia garantiza el precio).
async function convertir(req, res) {
  const idVenta = await pool.transaccion(async (conn) => {
    const cot = await vigenteParaEditar(conn, pid(req), req.params.id);
    const [partidas] = await conn.query(
      'SELECT id_producto, cantidad, precio_unitario, importe FROM detalle_cotizacion WHERE id_cotizacion = ?',
      [cot.id_cotizacion]);
    const id = await registrarVenta(conn, {
      usuario: req.usuario,
      id_cliente: cot.id_cliente,
      partidas,
      preciosFijos: true,
      porcentajeFijo: Number(cot.porcentaje_descuento),
      metodo_pago: req.body.metodo_pago,
      tipo_tarjeta: req.body.tipo_tarjeta,
      tipo_entrega: req.body.tipo_entrega,
      id_cotizacion: cot.id_cotizacion,
    });
    await conn.query("UPDATE cotizaciones SET estado = 'convertida' WHERE id_cotizacion = ?", [cot.id_cotizacion]);
    return id;
  });
  const [[v]] = await pool.query('SELECT folio FROM ventas WHERE id_venta = ?', [idVenta]);
  res.status(201).json({ mensaje: 'Cotización convertida en venta', id_venta: idVenta, folio: v.folio });
}

async function papeleriaDe(idPap) {
  const [rows] = await pool.query('SELECT nombre, giro, direccion, telefono, rfc FROM papelerias WHERE id_papeleria = ?', [idPap]);
  return rows[0];
}

// GET /api/cotizaciones/:id/pdf — la cotización en PDF para descargarla o mandarla por WhatsApp
async function pdf(req, res) {
  await actualizarVencidas();
  const cot = await detalle(pool, pid(req), req.params.id);
  const buf = await pdfCotizacion(cot, await papeleriaDe(pid(req)));
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `attachment; filename="Cotizacion-${cot.folio}.pdf"`);
  res.send(buf);
}

// POST /api/cotizaciones/:id/enviar { email } — manda la cotización en PDF al correo del cliente.
// Si no se indica el correo, se usa el que tiene guardado el cliente.
async function enviar(req, res) {
  await actualizarVencidas();
  const idPap = pid(req);
  const cot = await detalle(pool, idPap, req.params.id);
  if (cot.estado === 'cancelada') throw new HttpError(409, 'La cotización está cancelada; no se envía');
  const para = String(req.body.email || cot.email_cliente || '').trim();
  if (!para) throw new HttpError(400, 'El cliente no tiene correo registrado: escribe a qué correo se envía');
  if (!correo.correoValido(para)) throw new HttpError(400, 'Correo inválido');
  const pap = await papeleriaDe(idPap);
  const buf = await pdfCotizacion(cot, pap);
  const total = `$${Number(cot.total).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`;
  const vigencia = fechaSola(cot.vigencia);
  await correo.enviar({
    para,
    nombreRemitente: pap.nombre,
    asunto: `Cotización ${cot.folio} de ${pap.nombre}`,
    texto: `Hola, ${cot.cliente}:\n\nTe enviamos la cotización folio ${cot.folio} por ${total}, vigente hasta el ${vigencia}. La encontrarás en el PDF adjunto.\n\nLos precios están sujetos a existencia al momento de la compra.\n\n${pap.nombre}${pap.telefono ? ` · Tel. ${pap.telefono}` : ''}`,
    adjuntos: [{ filename: `Cotizacion-${cot.folio}.pdf`, content: buf, contentType: 'application/pdf' }],
  });
  await bitacora(req.usuario, 'Enviar cotización por correo', `Cotización ${cot.folio} · ${para}`);
  res.json({ mensaje: `Cotización ${cot.folio} enviada a ${para}` });
}

module.exports = { listar, obtener, crear, actualizar, cancelar, convertir, pdf, enviar };
