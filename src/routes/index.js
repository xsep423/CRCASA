// Todas las rutas de la API. Todo requiere sesión de empleado salvo /auth/login.
const router = require('express').Router();
const { manejar: m } = require('../utils/http');
const { ROLES, verificarToken, permitirRoles, requierePapeleria } = require('../middleware/auth');

const auth = require('../controllers/auth.controller');
const productos = require('../controllers/productos.controller');
const clientes = require('../controllers/clientes.controller');
const { clasificaciones, proveedores } = require('../controllers/catalogos.controller');
const cotizaciones = require('../controllers/cotizaciones.controller');
const ventas = require('../controllers/ventas.controller');
const facturas = require('../controllers/facturas.controller');
const compras = require('../controllers/compras.controller');
const admin = require('../controllers/admin.controller');
const cortes = require('../controllers/cortes.controller');
const reportes = require('../controllers/reportes.controller');

const todos = permitirRoles(...ROLES.TODOS);
const soloAdmin = permitirRoles(...ROLES.ADMIN);
const soloSoporte = permitirRoles(...ROLES.SOPORTE);

// ---------- Sesión ----------
router.post('/auth/login', m(auth.login));
// Foto de producto: sin token (una etiqueta <img> no lo manda); no es información privada
router.get('/imagenes/producto/:id', m(productos.verImagen));

router.use(verificarToken); // a partir de aquí, todo requiere token
router.get('/auth/perfil', auth.perfil);
router.post('/auth/papeleria', soloSoporte, m(auth.cambiarPapeleria));
router.post('/auth/password', m(auth.cambiarPassword));

// ---------- Papelerías y usuarios (solo soporte técnico, ve todas las papelerías) ----------
router.get('/papelerias', soloSoporte, m(admin.papelerias.listar));
router.post('/papelerias', soloSoporte, m(admin.papelerias.crear));
router.put('/papelerias/:id', soloSoporte, m(admin.papelerias.actualizar));
router.get('/usuarios', soloSoporte, m(admin.usuarios.listar));
router.post('/usuarios', soloSoporte, m(admin.usuarios.crear));
router.put('/usuarios/:id', soloSoporte, m(admin.usuarios.actualizar));

// A partir de aquí todo trabaja sobre la papelería del empleado
router.use(requierePapeleria);
router.get('/papeleria', todos, m(admin.papelerias.actual));

// ---------- Productos ----------
router.get('/productos', todos, m(productos.listar));
router.get('/productos/codigo/:codigo', todos, m(productos.porCodigo));
router.get('/productos/:id', todos, m(productos.obtener));
router.get('/productos/:id/movimientos', todos, m(productos.movimientos));
router.post('/productos', soloAdmin, m(productos.crear));
router.put('/productos/:id', soloAdmin, m(productos.actualizar));
router.put('/productos/:id/estado', soloAdmin, m(productos.cambiarEstado));
router.put('/productos/:id/imagen', soloAdmin, m(productos.subirImagen));
router.delete('/productos/:id/imagen', soloAdmin, m(productos.quitarImagen));

// ---------- Clasificaciones ----------
router.get('/clasificaciones', todos, m(clasificaciones.listar));
router.post('/clasificaciones', soloAdmin, m(clasificaciones.crear));
router.put('/clasificaciones/:id', soloAdmin, m(clasificaciones.actualizar));
router.delete('/clasificaciones/:id', soloAdmin, m(clasificaciones.eliminar));

// ---------- Clientes (a quienes vendemos) ----------
router.get('/clientes', todos, m(clientes.listar));
router.get('/clientes/codigo/:codigo', todos, m(clientes.porCodigo));
router.get('/clientes/:id', todos, m(clientes.obtener));
router.post('/clientes', soloAdmin, m(clientes.crear)); // el cajero solo elige cliente; registrar clientes es del administrador
router.put('/clientes/:id', todos, m(clientes.actualizar));
router.put('/clientes/:id/estado', soloAdmin, m(clientes.cambiarEstado));
router.get('/clientes/:id/historial', todos, m(clientes.historial));

// ---------- Proveedores (a quienes compramos) ----------
router.get('/proveedores', soloAdmin, m(proveedores.listar));
router.post('/proveedores', soloAdmin, m(proveedores.crear));
router.put('/proveedores/:id', soloAdmin, m(proveedores.actualizar));
router.put('/proveedores/:id/estado', soloAdmin, m(proveedores.cambiarEstado));
router.get('/proveedores/:id/compras', soloAdmin, m(proveedores.compras));

// ---------- Cotizaciones (no afectan existencia) ----------
router.get('/cotizaciones', todos, m(cotizaciones.listar));
router.get('/cotizaciones/:id', todos, m(cotizaciones.obtener));
router.post('/cotizaciones', todos, m(cotizaciones.crear));
router.put('/cotizaciones/:id', todos, m(cotizaciones.actualizar));
router.post('/cotizaciones/:id/cancelar', todos, m(cotizaciones.cancelar));
router.post('/cotizaciones/:id/convertir', todos, m(cotizaciones.convertir));
router.get('/cotizaciones/:id/pdf', todos, m(cotizaciones.pdf));
router.post('/cotizaciones/:id/enviar', todos, m(cotizaciones.enviar));

// ---------- Ventas (restan existencia) ----------
router.get('/ventas', todos, m(ventas.listar));
router.get('/ventas/:id', todos, m(ventas.obtener));
router.post('/ventas', todos, m(ventas.crear));
router.post('/ventas/:id/entregar', todos, m(ventas.entregar));
router.post('/ventas/:id/solicitud-factura', todos, m(ventas.solicitarFactura));
router.get('/ventas/:id/factura', todos, m(ventas.factura));
router.post('/ventas/:id/factura/timbrar', todos, m(ventas.timbrarFactura));
router.get('/ventas/:id/factura/:formato', todos, m(ventas.archivoFactura));
router.post('/ventas/:id/factura/cancelar', soloAdmin, m(ventas.cancelarFactura));
router.post('/ventas/:id/factura/enviar', todos, m(ventas.enviarFactura));

// Facturación: catálogos del SAT, facturas emitidas y factura global (público en general)
router.get('/sat/catalogos', todos, m(facturas.catalogos));
router.get('/facturas', soloAdmin, m(facturas.listar));
router.get('/facturas/global', soloAdmin, m(facturas.listarGlobales));
router.get('/facturas/global/previa', soloAdmin, m(facturas.previaGlobal));
router.post('/facturas/global', soloAdmin, m(facturas.emitirGlobal));
router.post('/facturas/global/:id/cancelar', soloAdmin, m(facturas.cancelarGlobal));
router.get('/facturas/global/:id/:formato', soloAdmin, m(facturas.archivoGlobal));
router.post('/ventas/:id/cancelar', soloAdmin, m(ventas.cancelar));

// ---------- Compras a proveedores (suman existencia) ----------
router.get('/compras', soloAdmin, m(compras.listar));
router.get('/compras/sugerencia', soloAdmin, m(compras.sugerencia));
router.get('/compras/:id', soloAdmin, m(compras.obtener));
router.post('/compras', soloAdmin, m(compras.crear));

// ---------- Administración ----------
router.get('/configuracion', todos, m(admin.configuracion.obtener));
router.put('/configuracion', soloAdmin, m(admin.configuracion.actualizar));
router.get('/resumen', soloAdmin, m(admin.resumen));
router.get('/reportes/ventas', soloAdmin, m(reportes.ventas));
router.get('/reportes/opciones', soloAdmin, m(reportes.opciones));
router.get('/reportes/ventas/exportar', soloAdmin, m(reportes.exportarVentas));
router.get('/reportes/inventario', soloAdmin, m(reportes.inventario));
router.get('/reportes/inventario/exportar', soloAdmin, m(reportes.exportarInventario));
router.get('/bitacora', soloAdmin, m(reportes.bitacora));
router.get('/bitacora/exportar', soloAdmin, m(reportes.exportarBitacora));

// ---------- Caja: apertura, entradas/salidas de efectivo y corte (cada empleado maneja la suya) ----------
router.get('/caja', todos, m(cortes.estado));
router.post('/caja/abrir', todos, m(cortes.abrir));
router.post('/caja/movimientos', todos, m(cortes.movimiento));
router.get('/caja/abiertas', soloAdmin, m(cortes.abiertas));
router.get('/cortes/actual', todos, m(cortes.estado));
router.get('/cortes', todos, m(cortes.listar));
router.get('/cortes/:id', todos, m(cortes.obtener));
router.post('/cortes', todos, m(cortes.crear));

module.exports = router;
