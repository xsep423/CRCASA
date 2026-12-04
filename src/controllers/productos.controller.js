const pool = require('../config/db');
const { HttpError } = require('../utils/http');
const { esAdmin, pid } = require('../middleware/auth');
const { movimiento, bitacora } = require('../services/registro');
const sat = require('../services/sat');

const BASE = `SELECT p.id_producto, p.codigo, p.nombre, p.descripcion, p.precio_venta, p.costo,
                       p.existencia, p.existencia_minima, p.id_clasificacion, p.clave_sat, p.clave_unidad, c.nombre AS clasificacion,
                       p.id_proveedor, pr.nombre AS proveedor, p.activo,
                       UNIX_TIMESTAMP(img.actualizado) AS imagen_v
                FROM productos p
                JOIN clasificaciones c ON c.id_clasificacion = p.id_clasificacion
                LEFT JOIN proveedores pr ON pr.id_proveedor = p.id_proveedor
                LEFT JOIN imagenes_producto img ON img.id_producto = p.id_producto
                WHERE p.id_papeleria = ?`;
const SELECT = `${BASE} AND p.activo = 1`;
// Filtro por estado: los deshabilitados solo los ve el administrador (para volver a habilitarlos)
const FILTRO_ESTADO = { activos: ' AND p.activo = 1', deshabilitados: ' AND p.activo = 0', todos: '' };

// GET /api/productos?buscar=&clasificacion=&bajo_minimo=1
// "buscar" coincide con código o nombre, para que el capturista teclee lo que tenga a la mano.
async function listar(req, res) {
  const { buscar, clasificacion, bajo_minimo } = req.query;
  const estado = esAdmin(req.usuario) && FILTRO_ESTADO[req.query.estado] !== undefined ? req.query.estado : 'activos';
  let sql = BASE + FILTRO_ESTADO[estado];
  const params = [pid(req)];
  if (buscar) { sql += ' AND (p.codigo LIKE ? OR p.nombre LIKE ?)'; params.push(`${buscar}%`, `%${buscar}%`); }
  if (clasificacion) { sql += ' AND p.id_clasificacion = ?'; params.push(clasificacion); }
  if (bajo_minimo) sql += ' AND p.existencia <= p.existencia_minima';
  sql += ' ORDER BY p.activo DESC, p.nombre LIMIT 500';
  const [rows] = await pool.query(sql, params);
  res.json(rows);
}

// GET /api/productos/codigo/:codigo  (lector de código de barras o tecleado)
async function porCodigo(req, res) {
  const [rows] = await pool.query(`${SELECT} AND p.codigo = ?`, [pid(req), req.params.codigo.trim().toUpperCase()]);
  if (!rows.length) throw new HttpError(404, 'No existe un producto con ese código');
  res.json(rows[0]);
}

async function obtener(req, res) {
  const [rows] = await pool.query(`${SELECT} AND p.id_producto = ?`, [pid(req), req.params.id]);
  if (!rows.length) throw new HttpError(404, 'Producto no encontrado');
  res.json(rows[0]);
}

function datos(body) {
  const { codigo, nombre, descripcion, precio_venta, costo = 0, existencia_minima = 0, id_clasificacion, id_proveedor } = body;
  if (!codigo || !String(codigo).trim()) throw new HttpError(400, 'El código es obligatorio');
  if (!nombre || nombre.trim().length < 3) throw new HttpError(400, 'Nombre inválido (mínimo 3 caracteres)');
  if (precio_venta === undefined || isNaN(precio_venta) || Number(precio_venta) < 0) throw new HttpError(400, 'Precio de venta inválido');
  if (isNaN(costo) || Number(costo) < 0) throw new HttpError(400, 'Costo inválido');
  if (!Number.isInteger(Number(existencia_minima)) || Number(existencia_minima) < 0) throw new HttpError(400, 'Existencia mínima inválida');
  if (!id_clasificacion) throw new HttpError(400, 'La clasificación es obligatoria');
  const claveSat = String(body.clave_sat || '01010101').trim();
  if (!/^\d{8}$/.test(claveSat)) throw new HttpError(400, 'La clave de producto del SAT son 8 dígitos (catálogo c_ClaveProdServ)');
  const unidad = String(body.clave_unidad || 'H87').toUpperCase();
  if (!sat.UNIDADES[unidad]) throw new HttpError(400, 'Clave de unidad inválida');
  return [String(codigo).trim().toUpperCase(), nombre.trim(), descripcion || null, precio_venta, costo,
    existencia_minima, id_clasificacion, id_proveedor || null, claveSat, unidad];
}

// La clasificación y el proveedor deben ser de la misma papelería
async function validarRelaciones(req, valores) {
  const [c] = await pool.query('SELECT 1 FROM clasificaciones WHERE id_clasificacion = ? AND id_papeleria = ?', [valores[6], pid(req)]);
  if (!c.length) throw new HttpError(400, 'La clasificación no existe');
  if (valores[7]) {
    const [p] = await pool.query('SELECT 1 FROM proveedores WHERE id_proveedor = ? AND id_papeleria = ? AND activo = 1', [valores[7], pid(req)]);
    if (!p.length) throw new HttpError(400, 'El proveedor no existe');
  }
  return valores;
}

// POST /api/productos (admin)
// La existencia inicial se captura solo al crear; después cambia únicamente con ventas y compras.
async function crear(req, res) {
  const valores = await validarRelaciones(req, datos(req.body));
  const existencia = Number(req.body.existencia || 0);
  if (!Number.isInteger(existencia) || existencia < 0) throw new HttpError(400, 'Existencia inicial inválida');
  const id = await pool.transaccion(async (conn) => {
    const [r] = await conn.query(
      `INSERT INTO productos (codigo, nombre, descripcion, precio_venta, costo, existencia_minima,
                              id_clasificacion, id_proveedor, clave_sat, clave_unidad, existencia, id_papeleria)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [...valores, existencia, pid(req)]);
    await movimiento(conn, { idPapeleria: pid(req), idProducto: r.insertId, tipo: 'inicial', cantidad: existencia,
      referencia: 'Existencia inicial', idUsuario: req.usuario.id });
    return r.insertId;
  });
  res.status(201).json({ mensaje: 'Producto creado', id });
}

// PUT /api/productos/:id (admin) — no modifica existencia
async function actualizar(req, res) {
  const [antes] = await pool.query('SELECT codigo, precio_venta FROM productos WHERE id_producto = ? AND id_papeleria = ?', [req.params.id, pid(req)]);
  const [r] = await pool.query(
    `UPDATE productos SET codigo=?, nombre=?, descripcion=?, precio_venta=?, costo=?, existencia_minima=?,
            id_clasificacion=?, id_proveedor=?, clave_sat=?, clave_unidad=?
     WHERE id_producto = ? AND id_papeleria = ? AND activo = 1`,
    [...(await validarRelaciones(req, datos(req.body))), req.params.id, pid(req)]);
  if (!r.affectedRows) throw new HttpError(404, 'Producto no encontrado');
  if (antes.length && Number(antes[0].precio_venta) !== Number(req.body.precio_venta)) {
    await bitacora(req.usuario, 'Cambiar precio', `${antes[0].codigo}: ${antes[0].precio_venta} → ${req.body.precio_venta}`);
  }
  res.json({ mensaje: 'Producto actualizado' });
}

// DELETE /api/productos/:id (admin) — baja lógica para no romper ventas pasadas
// PUT /api/productos/:id/estado {activo} — nunca se borra: sus ventas, compras y kárdex siguen en los reportes.
// Deshabilitado ya no aparece para vender, cotizar ni comprar; se puede volver a habilitar.
async function cambiarEstado(req, res) {
  const activo = req.body.activo ? 1 : 0;
  const [p] = await pool.query('SELECT codigo, nombre FROM productos WHERE id_producto = ? AND id_papeleria = ?', [req.params.id, pid(req)]);
  if (!p.length) throw new HttpError(404, 'Producto no encontrado');
  await pool.query('UPDATE productos SET activo = ? WHERE id_producto = ? AND id_papeleria = ?', [activo, req.params.id, pid(req)]);
  await bitacora(req.usuario, activo ? 'Habilitar producto' : 'Deshabilitar producto', `${p[0].codigo} ${p[0].nombre}`, { idPapeleria: pid(req) });
  res.json({ mensaje: `${p[0].nombre} ${activo ? 'habilitado' : 'deshabilitado'}` });
}

// GET /api/productos/:id/movimientos — kárdex: cada entrada y salida del producto
async function movimientos(req, res) {
  const [p] = await pool.query('SELECT id_producto, codigo, nombre, existencia FROM productos WHERE id_producto = ? AND id_papeleria = ?',
    [req.params.id, pid(req)]);
  if (!p.length) throw new HttpError(404, 'Producto no encontrado');
  const [rows] = await pool.query(
    `SELECT m.fecha, m.tipo, m.cantidad, m.existencia, m.referencia, u.nombre AS usuario
     FROM movimientos_inventario m LEFT JOIN usuarios u ON u.id_usuario = m.id_usuario
     WHERE m.id_producto = ? AND m.id_papeleria = ? ORDER BY m.id_movimiento DESC LIMIT 300`, [req.params.id, pid(req)]);
  res.json({ producto: p[0], movimientos: rows });
}

// ---------- Fotos ----------
// La foto se reduce en el navegador (máx. 400 px) y llega como data URL. Se guarda en la base porque
// Vercel no tiene disco permanente. La lista de productos solo trae imagen_v (fecha de la foto) y la
// foto se pide aparte con ?v=imagen_v, así el navegador la guarda en caché y no la vuelve a bajar.
const TIPOS_IMAGEN = ['image/webp', 'image/jpeg', 'image/png'];
const MAX_IMAGEN = 300 * 1024; // 300 KB ya reducida

// PUT /api/productos/:id/imagen {imagen: 'data:image/webp;base64,...'} (admin)
async function subirImagen(req, res) {
  const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(req.body.imagen || '');
  if (!m || !TIPOS_IMAGEN.includes(m[1])) throw new HttpError(400, 'La foto debe ser una imagen WebP, JPG o PNG');
  const datos = Buffer.from(m[2], 'base64');
  if (datos.length > MAX_IMAGEN) throw new HttpError(413, 'La foto pesa demasiado (máximo 300 KB después de reducirla)');
  const [p] = await pool.query('SELECT codigo, nombre FROM productos WHERE id_producto = ? AND id_papeleria = ?', [req.params.id, pid(req)]);
  if (!p.length) throw new HttpError(404, 'Producto no encontrado');
  await pool.query(
    `INSERT INTO imagenes_producto (id_producto, tipo, datos, actualizado) VALUES (?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE tipo = VALUES(tipo), datos = VALUES(datos), actualizado = NOW()`,
    [req.params.id, m[1], datos]);
  await bitacora(req.usuario, 'Foto de producto', `${p[0].codigo} ${p[0].nombre}`, { idPapeleria: pid(req) });
  res.json({ mensaje: 'Foto guardada' });
}

// DELETE /api/productos/:id/imagen (admin) — quitar la foto no afecta ningún reporte
async function quitarImagen(req, res) {
  const [r] = await pool.query(
    `DELETE i FROM imagenes_producto i JOIN productos p ON p.id_producto = i.id_producto
     WHERE i.id_producto = ? AND p.id_papeleria = ?`, [req.params.id, pid(req)]);
  if (!r.affectedRows) throw new HttpError(404, 'El producto no tiene foto');
  res.json({ mensaje: 'Foto quitada' });
}

// GET /api/imagenes/producto/:id?v=... — sin sesión porque una etiqueta <img> no manda el token;
// la foto de un producto no es un dato privado (es lo mismo que se ve en el mostrador).
async function verImagen(req, res) {
  const [r] = await pool.query('SELECT tipo, datos FROM imagenes_producto WHERE id_producto = ?', [req.params.id]);
  if (!r.length) throw new HttpError(404, 'Sin foto');
  res.set('Content-Type', r[0].tipo);
  res.set('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.send(r[0].datos);
}

module.exports = { listar, porCodigo, obtener, crear, actualizar, cambiarEstado, movimientos, subirImagen, quitarImagen, verImagen };
