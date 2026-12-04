// Catálogos sencillos: clasificaciones y proveedores
const pool = require('../config/db');
const { HttpError } = require('../utils/http');
const { pid } = require('../middleware/auth');
const { bitacora } = require('../services/registro');

// ---------- CLASIFICACIONES ----------
const clasificaciones = {
  async listar(req, res) {
    const [rows] = await pool.query(
      `SELECT c.*, (SELECT COUNT(*) FROM productos p WHERE p.id_clasificacion = c.id_clasificacion AND p.activo = 1) AS productos,
              (SELECT COUNT(*) FROM productos p WHERE p.id_clasificacion = c.id_clasificacion) AS productos_todos
       FROM clasificaciones c WHERE c.id_papeleria = ? ORDER BY nombre`, [pid(req)]);
    res.json(rows);
  },
  async crear(req, res) {
    const { nombre, descripcion } = req.body;
    if (!nombre || nombre.trim().length < 3) throw new HttpError(400, 'Nombre inválido');
    const [r] = await pool.query('INSERT INTO clasificaciones (id_papeleria, nombre, descripcion) VALUES (?,?,?)',
      [pid(req), nombre.trim(), descripcion || null]);
    res.status(201).json({ mensaje: 'Clasificación creada', id: r.insertId });
  },
  async actualizar(req, res) {
    const { nombre, descripcion } = req.body;
    if (!nombre || nombre.trim().length < 3) throw new HttpError(400, 'Nombre inválido');
    const [r] = await pool.query('UPDATE clasificaciones SET nombre=?, descripcion=? WHERE id_clasificacion=? AND id_papeleria=?',
      [nombre.trim(), descripcion || null, req.params.id, pid(req)]);
    if (!r.affectedRows) throw new HttpError(404, 'Clasificación no encontrada');
    res.json({ mensaje: 'Clasificación actualizada' });
  },
  // Solo se borra si nunca tuvo productos (si tuvo, aparece en los reportes por categoría)
  async eliminar(req, res) {
    const [[u]] = await pool.query('SELECT COUNT(*) AS n FROM productos WHERE id_clasificacion = ? AND id_papeleria = ?', [req.params.id, pid(req)]);
    if (u.n) throw new HttpError(409, 'Esta clasificación tiene productos (aunque estén deshabilitados) y aparece en los reportes: solo se puede renombrar');
    const [r] = await pool.query('DELETE FROM clasificaciones WHERE id_clasificacion = ? AND id_papeleria = ?', [req.params.id, pid(req)]);
    if (!r.affectedRows) throw new HttpError(404, 'Clasificación no encontrada');
    res.json({ mensaje: 'Clasificación eliminada' });
  },
};

// ---------- PROVEEDORES ----------
function datosProveedor({ nombre, contacto, telefono, email, rfc, direccion }) {
  if (!nombre || nombre.trim().length < 3) throw new HttpError(400, 'Nombre inválido');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Correo inválido');
  return [nombre.trim(), contacto || null, telefono || null, email || null, rfc ? rfc.toUpperCase() : null, direccion || null];
}

const proveedores = {
  async listar(req, res) {
    const filtro = { activos: ' AND activo = 1', deshabilitados: ' AND activo = 0', todos: '' }[req.query.estado] ?? ' AND activo = 1';
    const [rows] = await pool.query(`SELECT * FROM proveedores WHERE id_papeleria = ?${filtro} ORDER BY activo DESC, nombre`, [pid(req)]);
    res.json(rows);
  },
  async crear(req, res) {
    const [r] = await pool.query(
      'INSERT INTO proveedores (nombre, contacto, telefono, email, rfc, direccion, id_papeleria) VALUES (?,?,?,?,?,?,?)',
      [...datosProveedor(req.body), pid(req)]);
    res.status(201).json({ mensaje: 'Proveedor registrado', id: r.insertId });
  },
  async actualizar(req, res) {
    const [r] = await pool.query(
      'UPDATE proveedores SET nombre=?, contacto=?, telefono=?, email=?, rfc=?, direccion=? WHERE id_proveedor=? AND id_papeleria=? AND activo = 1',
      [...datosProveedor(req.body), req.params.id, pid(req)]);
    if (!r.affectedRows) throw new HttpError(404, 'Proveedor no encontrado');
    res.json({ mensaje: 'Proveedor actualizado' });
  },
  // PUT /api/proveedores/:id/estado {activo} — nunca se borra: sus compras siguen en los reportes
  async cambiarEstado(req, res) {
    const activo = req.body.activo ? 1 : 0;
    const [p] = await pool.query('SELECT nombre FROM proveedores WHERE id_proveedor = ? AND id_papeleria = ?', [req.params.id, pid(req)]);
    if (!p.length) throw new HttpError(404, 'Proveedor no encontrado');
    await pool.query('UPDATE proveedores SET activo = ? WHERE id_proveedor = ? AND id_papeleria = ?', [activo, req.params.id, pid(req)]);
    await bitacora(req.usuario, activo ? 'Habilitar proveedor' : 'Deshabilitar proveedor', p[0].nombre, { idPapeleria: pid(req) });
    res.json({ mensaje: `${p[0].nombre} ${activo ? 'habilitado' : 'deshabilitado'}` });
  },
  // GET /api/proveedores/:id/compras — lo que se le ha comprado al proveedor
  async compras(req, res) {
    const [p] = await pool.query('SELECT * FROM proveedores WHERE id_proveedor = ? AND id_papeleria = ?', [req.params.id, pid(req)]);
    if (!p.length) throw new HttpError(404, 'Proveedor no encontrado');
    const [[resumen]] = await pool.query(
      'SELECT COUNT(*) AS compras, COALESCE(SUM(total), 0) AS total, MAX(fecha) AS ultima FROM compras WHERE id_proveedor = ? AND id_papeleria = ?',
      [req.params.id, pid(req)]);
    const [compras] = await pool.query(
      `SELECT c.id_compra, c.folio, c.folio_proveedor, c.fecha, c.total, u.nombre AS usuario,
              (SELECT COUNT(*) FROM detalle_compra d WHERE d.id_compra = c.id_compra) AS productos
       FROM compras c JOIN usuarios u ON u.id_usuario = c.id_usuario
       WHERE c.id_proveedor = ? AND c.id_papeleria = ? ORDER BY c.fecha DESC, c.id_compra DESC LIMIT 200`, [req.params.id, pid(req)]);
    res.json({ proveedor: p[0], resumen: { ...resumen, compras: Number(resumen.compras), total: Number(resumen.total) }, compras });
  },
};

module.exports = { clasificaciones, proveedores };
