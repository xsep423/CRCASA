// VENTAS: operación con un CLIENTE. Sale mercancía -> se descuenta existencia (en transacción).
const pool = require('../config/db');
const { HttpError } = require('../utils/http');
const calc = require('../services/calculos');
const { pid } = require('../middleware/auth');
const { siguienteFolio, movimiento, bitacora } = require('../services/registro');
const { redondear } = require('../utils/http');
const pac = require('../services/facturama');
const sat = require('../services/sat');
const { turnoAbierto } = require('./cortes.controller');

const METODOS = ['efectivo', 'tarjeta', 'transferencia'];
const ENTREGAS = ['mostrador', 'recoger'];

// Se usa en POST /api/ventas y al convertir una cotización. Debe llamarse dentro de una transacción.
async function registrarVenta(conn, opts) {
  const { usuario, id_cliente, partidas, preciosFijos = false, porcentajeFijo, id_cotizacion = null } = opts;
  const metodo = opts.metodo_pago || 'efectivo';
  const entrega = opts.tipo_entrega || 'mostrador';
  if (!METODOS.includes(metodo)) throw new HttpError(400, 'Método de pago inválido');
  if (!ENTREGAS.includes(entrega)) throw new HttpError(400, 'Tipo de entrega inválido');
  // Para la factura importa si fue tarjeta de crédito (forma de pago 04) o de débito (28)
  const tipoTarjeta = metodo === 'tarjeta' ? opts.tipo_tarjeta : null;
  if (metodo === 'tarjeta' && !['credito', 'debito'].includes(tipoTarjeta)) throw new HttpError(400, 'Indica si la tarjeta es de crédito o de débito');

  const idPap = usuario.id_papeleria;
  // Toda venta se cobra en la caja abierta del empleado: sin apertura de caja no se puede vender
  const turno = await turnoAbierto(conn, idPap, usuario.id);
  if (!turno) throw new HttpError(409, 'Abre tu caja antes de registrar ventas: cuenta el efectivo con el que empiezas', { caja_cerrada: true });
  const cliente = await calc.obtenerCliente(conn, idPap, id_cliente);
  // FOR UPDATE: bloquea los productos para que dos ventas al mismo tiempo no vendan la misma pieza
  let lineas = await calc.armarPartidas(conn, idPap, partidas, { bloquear: true });
  if (preciosFijos) {
    const cotizado = new Map(partidas.map((p) => [Number(p.id_producto), p]));
    lineas = lineas.map((l) => ({
      ...l,
      precio_unitario: Number(cotizado.get(l.id_producto).precio_unitario),
      importe: Number(cotizado.get(l.id_producto).importe),
    }));
  }
  calc.validarExistencia(lineas);

  const pct = porcentajeFijo !== undefined ? porcentajeFijo : await calc.resolverDescuento(conn, cliente, opts.porcentaje_descuento);
  const t = calc.totales(lineas, pct);
  const estado = entrega === 'recoger' ? 'pendiente_entrega' : 'pagada';

  // Cobro en efectivo: si el capturista anota con cuánto pagó el cliente, se calcula el cambio
  let pagoCon = null;
  let cambio = null;
  if (metodo === 'efectivo' && opts.pago_con !== undefined && opts.pago_con !== null && opts.pago_con !== '') {
    pagoCon = Number(opts.pago_con);
    if (isNaN(pagoCon) || pagoCon < t.total) throw new HttpError(400, `El pago (${pagoCon}) no cubre el total de la venta (${t.total})`);
    cambio = redondear(pagoCon - t.total);
  }

  const folio = await siguienteFolio(conn, idPap, 'venta');
  const [r] = await conn.query(
    `INSERT INTO ventas (id_papeleria, folio, id_cliente, id_usuario, id_cotizacion, subtotal, porcentaje_descuento, descuento, total,
                         metodo_pago, tipo_tarjeta, pago_con, cambio, tipo_entrega, estado, id_turno)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [idPap, folio, cliente.id_cliente, usuario.id, id_cotizacion, t.subtotal, t.porcentaje_descuento, t.descuento, t.total,
      metodo, tipoTarjeta, pagoCon, cambio, entrega, estado, turno.id_turno]);
  await conn.query(
    'INSERT INTO detalle_venta (id_venta, id_producto, cantidad, precio_unitario, importe) VALUES ?',
    [lineas.map((l) => [r.insertId, l.id_producto, l.cantidad, l.precio_unitario, l.importe])]);
  for (const l of lineas) {
    await conn.query('UPDATE productos SET existencia = existencia - ? WHERE id_producto = ?', [l.cantidad, l.id_producto]);
    await movimiento(conn, { idPapeleria: idPap, idProducto: l.id_producto, tipo: 'venta', cantidad: -l.cantidad,
      referencia: `Venta ${folio}`, idUsuario: usuario.id });
  }
  return r.insertId;
}

async function detalle(conn, idPap, id) {
  const [cab] = await conn.query(
    `SELECT v.*, co.folio AS folio_cotizacion, c.codigo AS codigo_cliente, c.nombre AS cliente, c.rfc AS rfc_cliente, c.email AS email_cliente, u.nombre AS vendio,
            c.razon_social AS razon_social_cliente, c.regimen_fiscal AS regimen_cliente, c.codigo_postal_fiscal AS cp_cliente, c.uso_cfdi AS uso_cliente,
            sf.id_solicitud, sf.estado_cfdi, sf.uuid, fg.folio AS folio_global, fg.uuid AS uuid_global
     FROM ventas v
     LEFT JOIN facturas_globales fg ON fg.id_factura_global = v.id_factura_global AND fg.estado = 'timbrada'
     JOIN clientes c ON c.id_cliente = v.id_cliente
     JOIN usuarios u ON u.id_usuario = v.id_usuario
     LEFT JOIN solicitudes_factura sf ON sf.id_venta = v.id_venta
     LEFT JOIN cotizaciones co ON co.id_cotizacion = v.id_cotizacion
     WHERE v.id_venta = ? AND v.id_papeleria = ?`, [id, idPap]);
  if (!cab.length) throw new HttpError(404, 'Venta no encontrada');
  const [partidas] = await conn.query(
    `SELECT d.id_producto, p.codigo, p.nombre, p.clave_sat, p.clave_unidad, d.cantidad, d.precio_unitario, d.importe
     FROM detalle_venta d JOIN productos p ON p.id_producto = d.id_producto
     WHERE d.id_venta = ? ORDER BY d.id_detalle`, [id]);
  return { ...cab[0], partidas };
}

// GET /api/ventas?estado=&desde=&hasta=&buscar=
async function listar(req, res) {
  const { estado, desde, hasta, buscar } = req.query;
  let sql = `SELECT v.id_venta, v.folio, co.folio AS folio_cotizacion, v.fecha, v.total, v.porcentaje_descuento, v.metodo_pago, v.tipo_entrega, v.estado,
                    v.tipo_tarjeta, v.id_cotizacion, c.codigo AS codigo_cliente, c.nombre AS cliente, u.nombre AS vendio, sf.estado_cfdi,
                    fg.folio AS folio_global
             FROM ventas v
             LEFT JOIN solicitudes_factura sf ON sf.id_venta = v.id_venta
             LEFT JOIN facturas_globales fg ON fg.id_factura_global = v.id_factura_global AND fg.estado = 'timbrada'
             JOIN clientes c ON c.id_cliente = v.id_cliente
             JOIN usuarios u ON u.id_usuario = v.id_usuario
             LEFT JOIN cotizaciones co ON co.id_cotizacion = v.id_cotizacion
             WHERE v.id_papeleria = ?`;
  const params = [pid(req)];
  if (estado) { sql += ' AND v.estado = ?'; params.push(estado); }
  if (desde) { sql += ' AND DATE(v.fecha) >= ?'; params.push(desde); }
  if (hasta) { sql += ' AND DATE(v.fecha) <= ?'; params.push(hasta); }
  if (buscar) { sql += ' AND (c.nombre LIKE ? OR c.codigo LIKE ? OR v.folio = ?)'; params.push(`%${buscar}%`, `${buscar}%`, Number(buscar) || 0); }
  sql += ' ORDER BY v.id_venta DESC LIMIT 200';
  const [rows] = await pool.query(sql, params);
  res.json(rows);
}

async function obtener(req, res) {
  res.json(await detalle(pool, pid(req), req.params.id));
}

// POST /api/ventas  { id_cliente, partidas, porcentaje_descuento?, metodo_pago, tipo_entrega }
async function crear(req, res) {
  const id = await pool.transaccion((conn) => registrarVenta(conn, { ...req.body, usuario: req.usuario }));
  res.status(201).json({ mensaje: 'Venta registrada', venta: await detalle(pool, pid(req), id) });
}

// POST /api/ventas/:id/entregar — pedido para recoger que el cliente ya pasó a llevarse
async function entregar(req, res) {
  const [r] = await pool.query(
    "UPDATE ventas SET estado = 'entregada' WHERE id_venta = ? AND id_papeleria = ? AND estado = 'pendiente_entrega'",
    [req.params.id, pid(req)]);
  if (!r.affectedRows) throw new HttpError(409, 'La venta no es un pedido pendiente de entrega');
  res.json({ mensaje: 'Pedido entregado' });
}

// POST /api/ventas/:id/cancelar (admin) — regresa la mercancía a la existencia
async function cancelar(req, res) {
  await pool.transaccion(async (conn) => {
    const [rows] = await conn.query(
      `SELECT v.estado, v.folio, sf.estado_cfdi, fg.folio AS folio_global FROM ventas v
       LEFT JOIN solicitudes_factura sf ON sf.id_venta = v.id_venta
       LEFT JOIN facturas_globales fg ON fg.id_factura_global = v.id_factura_global AND fg.estado = 'timbrada'
       WHERE v.id_venta = ? AND v.id_papeleria = ? FOR UPDATE`, [req.params.id, pid(req)]);
    if (!rows.length) throw new HttpError(404, 'Venta no encontrada');
    if (rows[0].estado === 'cancelada') throw new HttpError(409, 'La venta ya estaba cancelada');
    // Una venta con CFDI vigente no se cancela solo en el sistema: el ingreso ya está reportado al SAT
    if (rows[0].estado_cfdi === 'timbrada') {
      throw new HttpError(409, 'La venta tiene factura vigente: primero cancela la factura con el motivo 03 (No se llevó a cabo la operación)');
    }
    if (rows[0].folio_global) {
      throw new HttpError(409, `La venta está en la factura global G-${rows[0].folio_global}: cancela esa factura global y vuélvela a emitir sin esta venta`);
    }
    const [partidas] = await conn.query('SELECT id_producto, cantidad FROM detalle_venta WHERE id_venta = ?', [req.params.id]);
    for (const p of partidas) {
      await conn.query('UPDATE productos SET existencia = existencia + ? WHERE id_producto = ?', [p.cantidad, p.id_producto]);
      await movimiento(conn, { idPapeleria: pid(req), idProducto: p.id_producto, tipo: 'cancelacion', cantidad: p.cantidad,
        referencia: `Cancelación venta ${rows[0].folio}`, idUsuario: req.usuario.id });
    }
    await conn.query("UPDATE ventas SET estado = 'cancelada' WHERE id_venta = ?", [req.params.id]);
    await bitacora(req.usuario, 'Cancelar venta', `Venta ${rows[0].folio}`, { conn });
  });
  res.json({ mensaje: 'Venta cancelada y existencia devuelta' });
}

// POST /api/ventas/:id/solicitud-factura  { rfc, razon_social, regimen_fiscal, codigo_postal, uso_cfdi, guardar_en_cliente }
// Si el cliente ya tiene sus datos fiscales se usan esos. Se validan como lo hace el PAC (RFC, régimen del tipo de
// persona, uso permitido para el régimen, C.P. y nombre sin régimen de capital) y, si se pide, se guardan en el cliente.
async function solicitarFactura(req, res) {
  const venta = await detalle(pool, pid(req), req.params.id);
  if (venta.estado === 'cancelada') throw new HttpError(409, 'No se puede facturar una venta cancelada');
  // Una venta de mostrador ("Público en general") también se factura si el cliente regresa con su ticket:
  // se capturan sus datos fiscales para esa factura (no se guardan en "Público en general").
  const esPublico = venta.codigo_cliente === 'PG';
  // Se pueden volver a capturar los datos si la factura se canceló o si el PAC la rechazó (por ejemplo, un C.P. equivocado)
  if (venta.id_solicitud && !['cancelada', 'error'].includes(venta.estado_cfdi)) throw new HttpError(409, 'Esta venta ya tiene una solicitud de factura');
  if (venta.folio_global) {
    throw new HttpError(409, `Esta venta ya se reportó en la factura global G-${venta.folio_global}. Para hacerle factura al cliente hay que cancelar la global con el motivo 04 (Operación nominativa relacionada en una factura global) y volver a emitirla sin esta venta`);
  }
  // El SAT pide expedir la factura en el mismo ejercicio en que se hizo la operación
  if (new Date(venta.fecha).getFullYear() < new Date().getFullYear()) {
    throw new HttpError(409, 'La venta es de un año anterior: ya no se puede facturar (la factura se expide dentro del mismo ejercicio)');
  }
  const b = req.body;
  if (esPublico) Object.assign(venta, { rfc_cliente: null, razon_social_cliente: null, regimen_cliente: null, cp_cliente: null, uso_cliente: null });
  const d = sat.validarReceptor({
    rfc: b.rfc || venta.rfc_cliente,
    razon_social: b.razon_social || venta.razon_social_cliente,
    regimen_fiscal: b.regimen_fiscal || venta.regimen_cliente,
    codigo_postal: b.codigo_postal || venta.cp_cliente,
    uso_cfdi: b.uso_cfdi || venta.uso_cliente || sat.usoPorDefecto(b.regimen_fiscal || venta.regimen_cliente),
  });
  let id;
  if (venta.id_solicitud) {
    // Factura cancelada o rechazada por el PAC: se vuelve a solicitar con los datos corregidos (el UUID cancelado se conserva)
    await pool.query(
      `UPDATE solicitudes_factura SET rfc=?, razon_social=?, uso_cfdi=?, regimen_fiscal=?, codigo_postal=?, id_usuario=?, fecha=NOW(),
              estado_cfdi='pendiente', uuid=NULL, id_cfdi_pac=NULL, fecha_timbrado=NULL, mensaje_pac=NULL,
              motivo_cancelacion=NULL, fecha_cancelacion=NULL
       WHERE id_solicitud = ?`, [d.rfc, d.razon_social, d.uso_cfdi, d.regimen_fiscal, d.codigo_postal, req.usuario.id, venta.id_solicitud]);
    id = venta.id_solicitud;
  } else {
    const [r] = await pool.query(
      `INSERT INTO solicitudes_factura (id_venta, rfc, razon_social, uso_cfdi, regimen_fiscal, codigo_postal, id_usuario)
       VALUES (?,?,?,?,?,?,?)`,
      [venta.id_venta, d.rfc, d.razon_social, d.uso_cfdi, d.regimen_fiscal, d.codigo_postal, req.usuario.id]);
    id = r.insertId;
  }
  if (!esPublico && b.guardar_en_cliente !== false && b.guardar_en_cliente !== 'false') {
    await pool.query(
      'UPDATE clientes SET rfc=?, razon_social=?, regimen_fiscal=?, codigo_postal_fiscal=?, uso_cfdi=? WHERE id_cliente = ? AND id_papeleria = ?',
      [d.rfc, d.razon_social, d.regimen_fiscal, d.codigo_postal, d.uso_cfdi, venta.id_cliente, pid(req)]);
  }
  await bitacora(req.usuario, 'Solicitud de factura', `Venta ${venta.folio} · RFC ${d.rfc}`);
  res.status(201).json({ mensaje: 'Solicitud de factura registrada', id_solicitud: id });
}

async function solicitudDe(idPap, idVenta) {
  const [rows] = await pool.query(
    `SELECT sf.*, u.nombre AS solicito FROM solicitudes_factura sf
     JOIN ventas v ON v.id_venta = sf.id_venta JOIN usuarios u ON u.id_usuario = sf.id_usuario
     WHERE sf.id_venta = ? AND v.id_papeleria = ?`, [idVenta, idPap]);
  if (!rows.length) throw new HttpError(404, 'La venta no tiene solicitud de factura');
  return rows[0];
}

// GET /api/ventas/:id/factura — estado de la solicitud y del timbrado
async function factura(req, res) {
  const sf = await solicitudDe(pid(req), req.params.id);
  res.json({ ...sf, prueba: true });
}

// Datos del emisor: por defecto el contribuyente de PRUEBA del SAT que acepta el sandbox.
// Cada papelería puede cambiarlos en configuración (claves cfdi_*), pero en sandbox solo sirven RFC de prueba.
async function emisorDe(idPap) {
  // (se exporta para la factura global)
  const [rows] = await pool.query("SELECT clave, valor FROM configuracion WHERE id_papeleria = ? AND clave LIKE 'cfdi\\_%'", [idPap]);
  const cfg = Object.fromEntries(rows.map((r) => [r.clave, r.valor]));
  return {
    rfc: cfg.cfdi_rfc || 'EKU9003173C9',
    nombre: cfg.cfdi_razon_social || 'ESCUELA KEMPER URGATE',
    regimen: cfg.cfdi_regimen || '601',
    cp: cfg.cfdi_cp || '42501',
  };
}

// POST /api/ventas/:id/factura/timbrar — manda el CFDI al sandbox del PAC y guarda el UUID
async function timbrarFactura(req, res) {
  const idPap = pid(req);
  const venta = await detalle(pool, idPap, req.params.id);
  const sf = await solicitudDe(idPap, req.params.id);
  if (sf.estado_cfdi === 'timbrada') throw new HttpError(409, `La factura ya está timbrada (UUID ${sf.uuid})`);
  if (sf.estado_cfdi === 'cancelada') throw new HttpError(409, 'La factura está cancelada: captura de nuevo los datos para emitir otra');
  if (venta.estado === 'cancelada') throw new HttpError(409, 'La venta está cancelada');
  const cfdi = pac.armarCfdi({ venta, solicitud: sf, emisor: await emisorDe(idPap) });
  let t;
  try {
    t = await pac.timbrar(cfdi);
  } catch (err) {
    // Solo queda como "rechazada" si el PAC respondió con un error; si falta configurar el
    // timbrado (503), la solicitud sigue pendiente y se puede timbrar en cuanto se configure.
    if (err.status !== 503) {
      await pool.query("UPDATE solicitudes_factura SET estado_cfdi = 'error', mensaje_pac = ? WHERE id_solicitud = ?",
        [String(err.message).slice(0, 500), sf.id_solicitud]);
    }
    throw err;
  }
  await pool.query(
    "UPDATE solicitudes_factura SET estado_cfdi = 'timbrada', uuid = ?, id_cfdi_pac = ?, fecha_timbrado = NOW(), mensaje_pac = NULL WHERE id_solicitud = ?",
    [t.uuid, t.id, sf.id_solicitud]);
  await bitacora(req.usuario, 'Timbrar CFDI de prueba', `Venta ${venta.folio} · UUID ${t.uuid}`);
  res.json({ mensaje: 'CFDI de prueba timbrado', uuid: t.uuid });
}

// POST /api/ventas/:id/factura/cancelar  { motivo: '02' | '03' }
//  02: la factura salió con errores y no se sustituye con otra relacionada (después se puede volver a emitir con los datos bien)
//  03: la operación no se llevó a cabo (por ejemplo, se va a cancelar la venta)
// El 01 se usa cuando primero se emite la factura que sustituye y se relaciona; el 04 es solo para la factura global.
async function cancelarFactura(req, res) {
  const motivo = String(req.body.motivo || '');
  if (!['02', '03'].includes(motivo)) {
    throw new HttpError(400, 'Motivo inválido: usa 02 (emitida con errores, se vuelve a facturar) o 03 (no se llevó a cabo la operación)');
  }
  const idPap = pid(req);
  const venta = await detalle(pool, idPap, req.params.id);
  const sf = await solicitudDe(idPap, req.params.id);
  if (sf.estado_cfdi !== 'timbrada') throw new HttpError(409, 'Solo se cancela una factura timbrada');
  const r = await pac.cancelar(sf.id_cfdi_pac, motivo);
  await pool.query(
    `UPDATE solicitudes_factura SET estado_cfdi = 'cancelada', motivo_cancelacion = ?, fecha_cancelacion = NOW(), uuid_cancelado = uuid
     WHERE id_solicitud = ?`, [motivo, sf.id_solicitud]);
  await bitacora(req.usuario, 'Cancelar CFDI de prueba', `Venta ${venta.folio} · UUID ${sf.uuid} · motivo ${motivo}`);
  res.json({ mensaje: r.estado === 'cancelada' ? 'Factura cancelada ante el SAT' : 'Cancelación solicitada: el cliente tiene que aceptarla', estado: r.estado });
}

// POST /api/ventas/:id/factura/enviar { email } — Facturama manda el PDF y el XML al correo del cliente
async function enviarFactura(req, res) {
  const idPap = pid(req);
  const venta = await detalle(pool, idPap, req.params.id);
  const sf = await solicitudDe(idPap, req.params.id);
  if (sf.estado_cfdi !== 'timbrada') throw new HttpError(409, 'Solo se envía una factura timbrada');
  const para = String(req.body.email || (venta.codigo_cliente !== 'PG' ? venta.email_cliente : '') || '').trim();
  if (!para) throw new HttpError(400, 'Escribe a qué correo se envía la factura');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) throw new HttpError(400, 'Correo inválido');
  const [[pap]] = await pool.query('SELECT nombre FROM papelerias WHERE id_papeleria = ?', [idPap]);
  await pac.enviarCorreo(sf.id_cfdi_pac, para, `Factura de su compra en ${pap.nombre} (venta ${venta.folio})`,
    'Factura de PRUEBA sin validez fiscal, generada con el sistema CRCASA.');
  await bitacora(req.usuario, 'Enviar factura por correo', `Venta ${venta.folio} · UUID ${sf.uuid} · ${para}`);
  res.json({ mensaje: `Factura enviada a ${para}` });
}

// GET /api/ventas/:id/factura/pdf | /xml — descarga el archivo que generó el PAC
async function archivoFactura(req, res) {
  const formato = req.params.formato;
  if (!['pdf', 'xml'].includes(formato)) throw new HttpError(400, 'Formato inválido');
  const sf = await solicitudDe(pid(req), req.params.id);
  if (sf.estado_cfdi !== 'timbrada') throw new HttpError(409, 'La factura todavía no está timbrada');
  const buf = await pac.descargar(formato, sf.id_cfdi_pac);
  res.set('Content-Type', formato === 'pdf' ? 'application/pdf' : 'application/xml');
  res.set('Content-Disposition', `attachment; filename="CFDI-prueba-${sf.uuid}.${formato}"`);
  res.send(buf);
}

module.exports = { registrarVenta, listar, obtener, crear, entregar, cancelar, solicitarFactura, factura, timbrarFactura, cancelarFactura, enviarFactura, archivoFactura, emisorDe };
