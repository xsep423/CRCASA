const pool = require('../config/db');
const { HttpError } = require('../utils/http');
const { esAdmin, pid } = require('../middleware/auth');
const { bitacora } = require('../services/registro');
const sat = require('../services/sat');

const CAMPOS = `id_cliente, codigo, nombre, telefono, email, rfc, direccion, porcentaje_descuento,
  razon_social, regimen_fiscal, codigo_postal_fiscal, uso_cfdi, activo`;
const FILTRO_ESTADO = { activos: ' AND activo = 1', deshabilitados: ' AND activo = 0', todos: '' };

// GET /api/clientes?buscar=
async function listar(req, res) {
  const { buscar } = req.query;
  const estado = esAdmin(req.usuario) && FILTRO_ESTADO[req.query.estado] !== undefined ? req.query.estado : 'activos';
  let sql = `SELECT ${CAMPOS} FROM clientes WHERE id_papeleria = ?${FILTRO_ESTADO[estado]}`;
  const params = [pid(req)];
  if (buscar) { sql += ' AND (codigo LIKE ? OR nombre LIKE ? OR telefono LIKE ? OR rfc LIKE ?)'; params.push(`${buscar}%`, `%${buscar}%`, `${buscar}%`, `${buscar}%`); }
  sql += ' ORDER BY (codigo = "PG") DESC, activo DESC, nombre LIMIT 500';
  const [rows] = await pool.query(sql, params);
  res.json(rows);
}

// GET /api/clientes/codigo/:codigo — lo usa la pantalla de captura para traer el descuento
async function porCodigo(req, res) {
  const [rows] = await pool.query(`SELECT ${CAMPOS} FROM clientes WHERE activo = 1 AND id_papeleria = ? AND codigo = ?`,
    [pid(req), req.params.codigo.trim().toUpperCase()]);
  if (!rows.length) throw new HttpError(404, 'No existe un cliente con ese código');
  res.json(rows[0]);
}

async function obtener(req, res) {
  const [rows] = await pool.query(`SELECT ${CAMPOS} FROM clientes WHERE id_cliente = ? AND id_papeleria = ? AND activo = 1`,
    [req.params.id, pid(req)]);
  if (!rows.length) throw new HttpError(404, 'Cliente no encontrado');
  res.json(rows[0]);
}

function validar(body) {
  const { nombre, email, rfc, porcentaje_descuento } = body;
  if (!nombre || nombre.trim().length < 3) throw new HttpError(400, 'Nombre inválido (mínimo 3 caracteres)');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Correo inválido');
  if (rfc) sat.validarRfc(sat.normalizarRfc(rfc));
  if (porcentaje_descuento !== undefined) {
    const p = Number(porcentaje_descuento);
    if (isNaN(p) || p < 0 || p > 100) throw new HttpError(400, 'El descuento debe estar entre 0 y 100');
  }
}

// Código automático C-0001, C-0002... si no se captura uno
async function siguienteCodigo(idPap) {
  const [rows] = await pool.query(
    "SELECT MAX(CAST(SUBSTRING(codigo, 3) AS UNSIGNED)) AS n FROM clientes WHERE id_papeleria = ? AND codigo REGEXP '^C-[0-9]+$'",
    [idPap]);
  return `C-${String((rows[0].n || 0) + 1).padStart(4, '0')}`;
}

// POST /api/clientes
// El capturista puede dar de alta clientes; solo el administrador asigna el % de descuento.
async function crear(req, res) {
  validar(req.body);
  const { nombre, telefono, email, direccion } = req.body;
  const f = sat.datosFiscalesCliente(req.body);
  const codigo = req.body.codigo ? String(req.body.codigo).trim().toUpperCase() : await siguienteCodigo(pid(req));
  const pct = esAdmin(req.usuario) ? Number(req.body.porcentaje_descuento || 0) : 0;
  const [r] = await pool.query(
    `INSERT INTO clientes (id_papeleria, codigo, nombre, telefono, email, rfc, direccion, porcentaje_descuento,
                           razon_social, regimen_fiscal, codigo_postal_fiscal, uso_cfdi)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [pid(req), codigo, nombre.trim(), telefono || null, email || null, f.rfc, direccion || null, pct,
      f.razon_social, f.regimen_fiscal, f.codigo_postal_fiscal, f.uso_cfdi]);
  if (pct > 0) await bitacora(req.usuario, 'Asignar descuento', `Cliente ${codigo}: ${pct}%`);
  res.status(201).json({ mensaje: 'Cliente registrado', id: r.insertId, codigo });
}

// PUT /api/clientes/:id
async function actualizar(req, res) {
  validar(req.body);
  const { nombre, telefono, email, direccion, porcentaje_descuento } = req.body;
  const f = sat.datosFiscalesCliente(req.body);
  const [actual] = await pool.query(
    'SELECT codigo, porcentaje_descuento FROM clientes WHERE id_cliente = ? AND id_papeleria = ? AND activo = 1', [req.params.id, pid(req)]);
  if (!actual.length) throw new HttpError(404, 'Cliente no encontrado');
  if (actual[0].codigo === 'PG') throw new HttpError(400, 'El cliente "Público en general" no se modifica');

  // Si no es administrador, conserva el descuento que ya tenía
  const pct = esAdmin(req.usuario) && porcentaje_descuento !== undefined
    ? Number(porcentaje_descuento) : actual[0].porcentaje_descuento;
  await pool.query(
    `UPDATE clientes SET nombre=?, telefono=?, email=?, rfc=?, direccion=?, porcentaje_descuento=?,
            razon_social=?, regimen_fiscal=?, codigo_postal_fiscal=?, uso_cfdi=?
     WHERE id_cliente = ? AND id_papeleria = ?`,
    [nombre.trim(), telefono || null, email || null, f.rfc, direccion || null, pct,
      f.razon_social, f.regimen_fiscal, f.codigo_postal_fiscal, f.uso_cfdi, req.params.id, pid(req)]);
  if (Number(pct) !== Number(actual[0].porcentaje_descuento)) {
    await bitacora(req.usuario, 'Cambiar descuento', `Cliente ${actual[0].codigo}: ${Number(actual[0].porcentaje_descuento)}% → ${Number(pct)}%`);
  }
  res.json({ mensaje: 'Cliente actualizado' });
}

// PUT /api/clientes/:id/estado {activo} (admin) — el cliente nunca se borra: sus ventas siguen en los reportes.
// Deshabilitado ya no aparece para venderle ni cotizarle; se puede volver a habilitar.
async function cambiarEstado(req, res) {
  const activo = req.body.activo ? 1 : 0;
  const [c] = await pool.query('SELECT codigo, nombre FROM clientes WHERE id_cliente = ? AND id_papeleria = ?', [req.params.id, pid(req)]);
  if (!c.length) throw new HttpError(404, 'Cliente no encontrado');
  if (c[0].codigo === 'PG') throw new HttpError(400, 'El cliente "Público en general" no se puede deshabilitar');
  await pool.query('UPDATE clientes SET activo = ? WHERE id_cliente = ? AND id_papeleria = ?', [activo, req.params.id, pid(req)]);
  await bitacora(req.usuario, activo ? 'Habilitar cliente' : 'Deshabilitar cliente', `${c[0].codigo} ${c[0].nombre}`, { idPapeleria: pid(req) });
  res.json({ mensaje: `${c[0].nombre} ${activo ? 'habilitado' : 'deshabilitado'}` });
}

// GET /api/clientes/:id/historial — lo que ha comprado el cliente (como el kárdex de un producto):
// resumen, sus ventas y cotizaciones, y los productos que más se lleva.
async function historial(req, res) {
  const id = req.params.id;
  const [c] = await pool.query(`SELECT ${CAMPOS} FROM clientes WHERE id_cliente = ? AND id_papeleria = ?`, [id, pid(req)]);
  if (!c.length) throw new HttpError(404, 'Cliente no encontrado');
  const [[resumen]] = await pool.query(
    `SELECT COUNT(*) AS compras, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(descuento), 0) AS ahorro,
            MIN(fecha) AS primera, MAX(fecha) AS ultima
     FROM ventas WHERE id_cliente = ? AND id_papeleria = ? AND estado <> 'cancelada'`, [id, pid(req)]);
  const [ventas] = await pool.query(
    `SELECT v.id_venta, v.folio, v.fecha, v.total, v.estado, v.metodo_pago, v.tipo_tarjeta,
            (SELECT COUNT(*) FROM detalle_venta d WHERE d.id_venta = v.id_venta) AS productos,
            sf.estado_cfdi AS factura
     FROM ventas v LEFT JOIN solicitudes_factura sf ON sf.id_venta = v.id_venta
     WHERE v.id_cliente = ? AND v.id_papeleria = ? ORDER BY v.fecha DESC, v.id_venta DESC LIMIT 200`, [id, pid(req)]);
  const [cotizaciones] = await pool.query(
    `SELECT id_cotizacion, folio, fecha, vigencia, total, estado FROM cotizaciones
     WHERE id_cliente = ? AND id_papeleria = ? ORDER BY fecha DESC LIMIT 50`, [id, pid(req)]);
  const [productos] = await pool.query(
    `SELECT p.codigo, p.nombre, SUM(d.cantidad) AS piezas, SUM(d.importe) AS importe
     FROM detalle_venta d JOIN ventas v ON v.id_venta = d.id_venta JOIN productos p ON p.id_producto = d.id_producto
     WHERE v.id_cliente = ? AND v.id_papeleria = ? AND v.estado <> 'cancelada'
     GROUP BY p.id_producto, p.codigo, p.nombre ORDER BY piezas DESC LIMIT 5`, [id, pid(req)]);
  const compras = Number(resumen.compras);
  res.json({
    cliente: c[0],
    resumen: { ...resumen, compras, total: Number(resumen.total), ahorro: Number(resumen.ahorro),
      promedio: compras ? Math.round(Number(resumen.total) / compras * 100) / 100 : 0 },
    ventas, cotizaciones, productos,
  });
}

module.exports = { listar, porCodigo, obtener, crear, actualizar, cambiarEstado, historial };
