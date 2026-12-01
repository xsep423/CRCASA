// Pruebas del Avance 5: timbrado de CFDI de prueba (contra un PAC simulado que valida montos como el SAT)
// y descarga real de reportes en Excel (.xlsx) y PDF.
require('dotenv').config();
const http = require('node:http');
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const ExcelJS = require('exceljs');

// PAC simulado: misma ruta y forma de respuesta que el sandbox de Facturama
const recibidos = [];
const cancelaciones = [];
const correosPac = [];
const pacFalso = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c) => { cuerpo += c; });
  req.on('end', () => {
    const responder = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (!req.headers.authorization?.startsWith('Basic ')) return responder(401, { Message: 'Sin credenciales' });
    if (req.method === 'POST' && req.url === '/api-lite/3/cfdis') {
      const c = JSON.parse(cuerpo);
      recibidos.push(c);
      const global = c.Receiver.Rfc === 'XAXX010101000' && c.GlobalInformation && c.Receiver.CfdiUse === 'S01' && c.Receiver.FiscalRegime === '616';
      if (c.Receiver.Rfc !== 'URE180429TM6' && !global) return responder(400, { Message: 'La solicitud no es válida.', ModelState: { 'Receiver.Rfc': ['El RFC del receptor no está en la lista de RFC de prueba'] } });
      for (const it of c.Items) {
        // Reglas del SAT: Importe = Cantidad x ValorUnitario (tolerancia de redondeo) e IVA = 16 % de la base
        const base = it.Subtotal - (it.Discount || 0);
        if (Math.abs(it.UnitPrice * it.Quantity - it.Subtotal) > 0.01) return responder(400, { Message: 'Importe no cuadra' });
        if (Math.abs(it.Taxes[0].Base - base) > 0.001) return responder(400, { Message: 'La base del IVA no es importe menos descuento' });
        if (Math.abs(it.Taxes[0].Base * 0.16 - it.Taxes[0].Total) > 0.01) return responder(400, { Message: 'IVA no cuadra' });
        if (Math.abs(base + it.Taxes[0].Total - it.Total) > 0.001) return responder(400, { Message: 'Total no cuadra' });
      }
      return responder(201, { Id: 'pac-' + recibidos.length, Total: c.Items.reduce((s, i) => s + i.Total, 0),
        Complement: { TaxStamp: { Uuid: `6F1D3C2A-0000-4000-8000-${String(recibidos.length).padStart(12, "0")}` } } });
    }
    if (req.method === 'POST' && req.url.startsWith('/Cfdi?')) {
      const q = Object.fromEntries(new URLSearchParams(req.url.split('?')[1]));
      correosPac.push(q);
      return responder(200, { success: true, msj: 'Se envió el correo' });
    }
    const cancel = /^\/api-lite\/cfdis\/([^?]+)\?(.+)$/.exec(req.url);
    if (req.method === 'DELETE' && cancel) {
      cancelaciones.push({ id: cancel[1], ...Object.fromEntries(new URLSearchParams(cancel[2])) });
      return responder(200, { Status: 'canceled', Message: 'Cancelado' });
    }
    const m = /^\/cfdi\/(pdf|xml)\/issuedLite\/(.+)$/.exec(req.url);
    if (req.method === 'GET' && m) {
      const contenido = m[1] === 'xml' ? '<?xml version="1.0"?><cfdi:Comprobante Version="4.0"/>' : '%PDF-1.4 prueba';
      return responder(200, { ContentType: m[1], ContentEncoding: 'UTF-8', Content: Buffer.from(contenido).toString('base64') });
    }
    responder(404, { Message: 'No encontrado' });
  });
});

let base, server;
const s = Date.now().toString().slice(-6) + 'u';
const tokens = {};
let app, pool;
const api = async (quien, metodo, url, body) => {
  const res = await fetch(base + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(tokens[quien] ? { Authorization: `Bearer ${tokens[quien]}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const tipo = res.headers.get('content-type') || '';
  return { status: res.status, tipo, disp: res.headers.get('content-disposition'),
    data: tipo.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
};
const login = async (quien, usuario) => {
  tokens[quien] = (await api(null, 'POST', '/auth/login', { usuario, password: 'Prueba12345' })).data.token;
};

let prod, prod2, clientePrueba, clienteFalso;

test.before(async () => {
  await new Promise((r) => pacFalso.listen(0, r));
  process.env.FACTURAMA_URL = `http://localhost:${pacFalso.address().port}`;
  process.env.FACTURAMA_USUARIO = 'demo';
  process.env.FACTURAMA_PASSWORD = 'demo';
  app = require('../src/app');
  pool = require('../src/config/db');
  server = app.listen(0);
  base = `http://localhost:${server.address().port}/api`;
  const hash = await bcrypt.hash('Prueba12345', 4);
  const crear = (u, rol, pap) => pool.query('INSERT INTO usuarios (id_papeleria, nombre, usuario, password_hash, rol) VALUES (?,?,?,?,?)',
    [pap, `Prueba ${u}`, u, hash, rol]);
  await crear(`u5_sop_${s}`, 'soporte', null);
  await login('sop', `u5_sop_${s}`);
  const pap = (await api('sop', 'POST', '/papelerias', { nombre: `Papelería U5 ${s}` })).data.id;
  await crear(`u5_adm_${s}`, 'administrador', pap);
  await crear(`u5_caj_${s}`, 'capturista', pap);
  await login('adm', `u5_adm_${s}`);
  await login('caj', `u5_caj_${s}`);
  await api('caj', 'POST', '/caja/abrir', { fondo_inicial: 300 });
  const clas = (await api('adm', 'GET', '/clasificaciones')).data[0].id_clasificacion;
  prod = (await api('adm', 'POST', '/productos', { codigo: 'U5-1', nombre: 'Cuaderno profesional', precio_venta: 37.5, existencia: 50, existencia_minima: 5, id_clasificacion: clas })).data.id;
  prod2 = (await api('adm', 'POST', '/productos', { codigo: 'U5-2', nombre: 'Pluma azul', precio_venta: 8.9, existencia: 9, existencia_minima: 10, id_clasificacion: clas })).data.id;
  clientePrueba = (await api('adm', 'POST', '/clientes', { codigo: 'URE', nombre: 'Universidad Robótica Española', rfc: 'URE180429TM6', porcentaje_descuento: 7 })).data.id;
  clienteFalso = (await api('adm', 'POST', '/clientes', { codigo: 'FALSO', nombre: 'Cliente sin RFC de prueba', rfc: 'XYZ010101AB1' })).data.id;
});
test.after(async () => { server.close(); pacFalso.close(); await pool.end(); });

const vender = async (cliente) => (await api('caj', 'POST', '/ventas', {
  id_cliente: cliente, metodo_pago: 'tarjeta', tipo_tarjeta: 'credito',
  partidas: [{ id_producto: prod, cantidad: 3 }, { id_producto: prod2, cantidad: 2 }] })).data.venta;
const datosFiscales = { rfc: 'URE180429TM6', razon_social: 'Universidad Robotica Española', regimen_fiscal: '601', codigo_postal: '86991', uso_cfdi: 'G03' };

test('solicitud de factura exige régimen fiscal y código postal (CFDI 4.0)', async () => {
  const v = await vender(clientePrueba);
  const sin = await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, { rfc: 'URE180429TM6' });
  assert.equal(sin.status, 400);
  const ok = await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales);
  assert.equal(ok.status, 201);
  const sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  assert.equal(sf.estado_cfdi, 'pendiente');
  assert.equal(sf.razon_social, 'UNIVERSIDAD ROBOTICA ESPAÑOLA');
});

test('timbra el CFDI de prueba: desglosa IVA, cuadra con la venta y guarda el UUID', async () => {
  const v = await vender(clientePrueba);
  await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales);
  const t = await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`);
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.match(t.data.uuid, /^[0-9A-F-]{36}$/);
  const c = recibidos.at(-1);
  assert.equal(c.Issuer.Rfc, 'EKU9003173C9');
  assert.equal(c.PaymentForm, '04');
  assert.equal(c.Folio, String(v.folio));
  const totalCfdi = c.Items.reduce((s, i) => s + i.Total, 0);
  assert.ok(Math.abs(totalCfdi - Number(v.total)) <= 0.02, `CFDI ${totalCfdi} vs venta ${v.total}`);
  const sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  assert.equal(sf.estado_cfdi, 'timbrada');
  assert.equal(sf.uuid, t.data.uuid);
  // No se puede timbrar dos veces
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`)).status, 409);
  // Descarga de XML y PDF
  const xml = await api('caj', 'GET', `/ventas/${v.id_venta}/factura/xml`);
  assert.equal(xml.status, 200);
  assert.match(xml.data.toString(), /cfdi:Comprobante/);
  assert.match(xml.disp, /CFDI-prueba-.*\.xml/);
  const pdf = await api('caj', 'GET', `/ventas/${v.id_venta}/factura/pdf`);
  assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
});

test('si el PAC rechaza, se guarda el error y se puede corregir y reintentar', async () => {
  const v = await vender(clienteFalso);
  await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, { ...datosFiscales, rfc: 'XYZ010101AB1', razon_social: 'Cliente' });
  const t = await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`);
  assert.equal(t.status, 502);
  assert.match(t.data.error, /RFC del receptor/);
  const sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  assert.equal(sf.estado_cfdi, 'error');
  assert.match(sf.mensaje_pac, /RFC del receptor/);
  const pdf = await api('caj', 'GET', `/ventas/${v.id_venta}/factura/pdf`);
  assert.equal(pdf.status, 409);
});

test('sin credenciales del PAC la solicitud sigue pendiente y no se marca como rechazada', async () => {
  const v = await vender(clientePrueba);
  await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales);
  const guardado = process.env.FACTURAMA_PASSWORD;
  delete process.env.FACTURAMA_PASSWORD;
  try {
    const t = await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`);
    assert.equal(t.status, 503);
    assert.match(t.data.error, /no está configurado/);
  } finally { process.env.FACTURAMA_PASSWORD = guardado; }
  const sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  assert.equal(sf.estado_cfdi, 'pendiente');
  assert.equal(sf.mensaje_pac, null);
});

test('reporte de ventas en Excel real (.xlsx) con fórmula de total', async () => {
  const r = await api('adm', 'GET', '/reportes/ventas/exportar?formato=xlsx&agrupar=producto');
  assert.equal(r.status, 200);
  assert.match(r.tipo, /spreadsheetml/);
  assert.match(r.disp, /reporte-ventas-producto-.*\.xlsx/);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(r.data);
  const hoja = libro.getWorksheet('Ventas');
  assert.match(String(hoja.getCell('A1').value), /Papelería U5/);
  let formula = null;
  hoja.eachRow((fila) => fila.eachCell((c) => { if (c.formula) formula = c.formula; }));
  assert.match(formula, /^SUM\(D\d+:D\d+\)$/);
});

test('reportes de ventas, inventario y bitácora en PDF', async () => {
  for (const url of ['/reportes/ventas/exportar?formato=pdf', '/reportes/inventario/exportar?formato=pdf', '/bitacora/exportar?formato=pdf']) {
    const r = await api('adm', 'GET', url);
    assert.equal(r.status, 200, url);
    assert.equal(r.tipo, 'application/pdf');
    assert.equal(r.data.subarray(0, 4).toString(), '%PDF');
  }
  const inv = (await api('adm', 'GET', '/reportes/inventario')).data;
  assert.equal(inv.resumen.por_reabastecer, 1); // la pluma quedó abajo del mínimo
  assert.equal((await api('adm', 'GET', '/reportes/ventas/exportar?formato=doc')).status, 400);
  assert.equal((await api('caj', 'GET', '/reportes/inventario/exportar?formato=pdf')).status, 403);
});

test('reporte de ventas por categoría: cada categoría con sus productos, subtotal y filtros', async () => {
  const q = 'desde=2026-01-01&hasta=2099-12-31';
  const r = (await api('adm', 'GET', `/reportes/ventas?agrupar=categoria&${q}`)).data;
  assert.equal(r.agrupar, 'categoria');
  assert.ok(r.categorias.length >= 1);
  for (const c of r.categorias) {
    const suma = c.productos.reduce((s, p) => s + Number(p.total), 0);
    assert.ok(Math.abs(suma - Number(c.total)) < 0.02, `subtotal de ${c.categoria}`);
    assert.equal(c.productos.reduce((s, p) => s + Number(p.piezas), 0), Number(c.piezas));
  }
  const totalCats = r.categorias.reduce((s, c) => s + Number(c.total), 0);
  assert.ok(Math.abs(totalCats - Number(r.resumen.total)) < 0.02);
  // Filtros: categoría, empleado y forma de pago
  const op = (await api('adm', 'GET', '/reportes/opciones')).data;
  const cat = op.categorias.find((c) => c.nombre === r.categorias[0].categoria);
  const soloCat = (await api('adm', 'GET', `/reportes/ventas?agrupar=categoria&categoria=${cat.id}&${q}`)).data;
  assert.equal(soloCat.categorias.length, 1);
  assert.match(soloCat.filtros.join(), /categoría/);
  const caj = op.empleados.find((e) => e.rol === 'capturista');
  const porEmpleado = (await api('adm', 'GET', `/reportes/ventas?agrupar=dia&empleado=${caj.id}&${q}`)).data;
  assert.ok(Number(porEmpleado.resumen.ventas) >= 1);
  const tarjeta = (await api('adm', 'GET', `/reportes/ventas?agrupar=dia&metodo=transferencia&${q}`)).data;
  assert.equal(Number(tarjeta.resumen.ventas), 0);
  assert.equal((await api('adm', 'GET', `/reportes/ventas?metodo=cheque&${q}`)).status, 400);
  // Excel: subtotales por categoría como fórmula y total como suma de subtotales
  const x = await api('adm', 'GET', `/reportes/ventas/exportar?formato=xlsx&agrupar=categoria&${q}`);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(x.data);
  const formulas = [];
  libro.getWorksheet('Ventas').eachRow((fila) => fila.eachCell((c) => { if (c.formula) formulas.push(c.formula); }));
  assert.ok(formulas.some((f) => /^SUM\(D\d+:D\d+\)$/.test(f)), 'subtotal por categoría');
  assert.ok(formulas.some((f) => /^SUM\(D\d+(,D\d+)*\)$/.test(f) && !f.includes(':')), 'total de subtotales');
  const pdf = await api('adm', 'GET', `/reportes/ventas/exportar?formato=pdf&agrupar=categoria&${q}`);
  assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
});

test('inventario dividido por categoría con subtotales y filtro de reabastecer', async () => {
  const inv = (await api('adm', 'GET', '/reportes/inventario')).data;
  assert.ok(inv.categorias.length >= 1);
  for (const c of inv.categorias) {
    assert.equal(c.existencia, c.lista.reduce((s, p) => s + Number(p.existencia), 0));
  }
  const bajos = (await api('adm', 'GET', '/reportes/inventario?reabastecer=1')).data;
  assert.ok(bajos.filas.every((p) => p.alerta === 'Reabastecer'));
  const x = await api('adm', 'GET', '/reportes/inventario/exportar?formato=xlsx&reabastecer=1');
  assert.equal(x.status, 200);
});

test('datos fiscales del cliente: se validan como lo hace el SAT y la factura los toma solos', async () => {
  const base = { nombre: 'Cliente fiscal' };
  // incompletos, régimen de persona física con RFC de empresa, "S.A. de C.V." en el nombre, uso no permitido
  assert.equal((await api('adm', 'POST', '/clientes', { ...base, rfc: 'URE180429TM6', razon_social: 'UNIVERSIDAD ROBOTICA ESPAÑOLA' })).status, 400);
  const fisica = await api('adm', 'POST', '/clientes', { ...base, rfc: 'URE180429TM6', razon_social: 'UNIVERSIDAD ROBOTICA ESPAÑOLA', regimen_fiscal: '612', codigo_postal_fiscal: '86991' });
  assert.equal(fisica.status, 400);
  assert.match(fisica.data.error, /no es de persona moral/);
  const sa = await api('adm', 'POST', '/clientes', { ...base, rfc: 'URE180429TM6', razon_social: 'Universidad Robotica Española S.A. de C.V.', regimen_fiscal: '601', codigo_postal_fiscal: '86991' });
  assert.equal(sa.status, 400);
  assert.match(sa.data.error, /régimen de capital/);
  const uso = await api('adm', 'POST', '/clientes', { ...base, rfc: 'PELA850101AB1', razon_social: 'ANA PEREZ LOPEZ', regimen_fiscal: '605', codigo_postal_fiscal: '22000', uso_cfdi: 'G03' });
  assert.equal(uso.status, 400);
  assert.match(uso.data.error, /S01/);
  const ok = await api('adm', 'POST', '/clientes', { ...base, codigo: 'FISC', rfc: 'ure180429tm6', razon_social: 'universidad robotica española', regimen_fiscal: '601', codigo_postal_fiscal: '86991' });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  const c = (await api('adm', 'GET', '/clientes/codigo/FISC')).data;
  assert.equal(c.rfc, 'URE180429TM6');
  assert.equal(c.uso_cfdi, 'G03');
  // La solicitud de factura ya no pide nada: usa lo guardado en el cliente
  const v = (await api('caj', 'POST', '/ventas', { id_cliente: ok.data.id, partidas: [{ id_producto: prod, cantidad: 1 }] })).data.venta;
  const sol = await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, {});
  assert.equal(sol.status, 201, JSON.stringify(sol.data));
  const sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  assert.equal(sf.razon_social, 'UNIVERSIDAD ROBOTICA ESPAÑOLA');
  assert.equal(sf.codigo_postal, '86991');
});

test('tarjeta de débito es forma de pago 28 y el descuento del cliente va desglosado en cada concepto', async () => {
  const sinTipo = await api('caj', 'POST', '/ventas', { id_cliente: clientePrueba, metodo_pago: 'tarjeta', partidas: [{ id_producto: prod, cantidad: 1 }] });
  assert.equal(sinTipo.status, 400);
  const v = (await api('caj', 'POST', '/ventas', { id_cliente: clientePrueba, metodo_pago: 'tarjeta', tipo_tarjeta: 'debito',
    partidas: [{ id_producto: prod, cantidad: 2 }] })).data.venta;
  await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales);
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`)).status, 200);
  const c = recibidos.at(-1);
  assert.equal(c.PaymentForm, '28');
  assert.equal(c.Items[0].ProductCode, '01010101');
  assert.ok(c.Items[0].Discount > 0, 'el descuento del 7 % aparece en el concepto');
  assert.ok(Math.abs(c.Items.reduce((s, i) => s + i.Total, 0) - Number(v.total)) <= 0.02);
});

test('un ticket de mostrador se factura con los datos que trae el cliente; la clave SAT del producto llega al CFDI', async () => {
  const [pg] = (await api('caj', 'GET', '/clientes?buscar=PG')).data;
  const clas = (await api('adm', 'GET', '/clasificaciones')).data[0].id_clasificacion;
  const p = (await api('adm', 'POST', '/productos', { codigo: 'U5-BOL', nombre: 'Bolígrafo negro', precio_venta: 10, existencia: 20,
    id_clasificacion: clas, clave_sat: '44121704', clave_unidad: 'H87' })).data.id;
  assert.equal((await api('adm', 'POST', '/productos', { codigo: 'U5-X', nombre: 'Clave mala', precio_venta: 1, id_clasificacion: clas, clave_sat: '123' })).status, 400);
  const v = (await api('caj', 'POST', '/ventas', { id_cliente: pg.id_cliente, partidas: [{ id_producto: p, cantidad: 3 }] })).data.venta;
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales)).status, 201);
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`)).status, 200);
  assert.equal(recibidos.at(-1).Items[0].ProductCode, '44121704');
  assert.equal(recibidos.at(-1).PaymentForm, '01');
  const pg2 = (await api('caj', 'GET', '/clientes?buscar=PG')).data[0];
  assert.equal(pg2.rfc, null, 'no se guardan datos fiscales en "Público en general"');
});

test('cancelar factura con motivo: 02 permite volver a facturar; con factura vigente no se cancela la venta', async () => {
  const v = (await api('caj', 'POST', '/ventas', { id_cliente: clientePrueba, metodo_pago: 'tarjeta', tipo_tarjeta: 'credito',
    partidas: [{ id_producto: prod, cantidad: 1 }] })).data.venta;
  await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales);
  await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`);
  const uuid1 = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data.uuid;
  assert.equal((await api('adm', 'POST', `/ventas/${v.id_venta}/cancelar`)).status, 409);
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/cancelar`, { motivo: '02' })).status, 403);
  assert.equal((await api('adm', 'POST', `/ventas/${v.id_venta}/factura/cancelar`, { motivo: '04' })).status, 400);
  const c = await api('adm', 'POST', `/ventas/${v.id_venta}/factura/cancelar`, { motivo: '02' });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(cancelaciones.at(-1).motive, '02');
  assert.equal(cancelaciones.at(-1).uuidReplacement, undefined);
  let sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  assert.equal(sf.estado_cfdi, 'cancelada');
  assert.equal(sf.uuid_cancelado, uuid1);
  // Se vuelve a facturar con los datos corregidos
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, { ...datosFiscales, uso_cfdi: 'G01' })).status, 201);
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`)).status, 200);
  sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  assert.equal(sf.uso_cfdi, 'G01');
  assert.notEqual(sf.uuid, uuid1);
  // Motivo 03 (no se llevó a cabo) y entonces sí se cancela la venta
  assert.equal((await api('adm', 'POST', `/ventas/${v.id_venta}/factura/cancelar`, { motivo: '03' })).status, 200);
  assert.equal((await api('adm', 'POST', `/ventas/${v.id_venta}/cancelar`)).status, 200);
});

test('factura global: junta las ventas sin factura, a PUBLICO EN GENERAL, un concepto por ticket', async () => {
  const [pg] = (await api('caj', 'GET', '/clientes?buscar=PG')).data;
  const v1 = (await api('caj', 'POST', '/ventas', { id_cliente: pg.id_cliente, partidas: [{ id_producto: prod, cantidad: 1 }] })).data.venta;
  const v2 = (await api('caj', 'POST', '/ventas', { id_cliente: pg.id_cliente, metodo_pago: 'transferencia', partidas: [{ id_producto: prod, cantidad: 2 }] })).data.venta;
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Tijuana' });
  const previa = (await api('adm', 'GET', `/facturas/global/previa?periodicidad=01&fecha=${hoy}`)).data;
  assert.ok(previa.ventas.some((v) => v.folio === v1.folio) && previa.ventas.some((v) => v.folio === v2.folio));
  assert.ok(previa.ventas.every((v) => v.folio !== undefined));
  // semana y mes todavía no terminan
  assert.equal((await api('adm', 'POST', '/facturas/global', { periodicidad: '04', fecha: hoy })).status, 409);
  assert.equal((await api('caj', 'POST', '/facturas/global', { periodicidad: '01', fecha: hoy })).status, 403);
  const g = await api('adm', 'POST', '/facturas/global', { periodicidad: '01', fecha: hoy });
  assert.equal(g.status, 201, JSON.stringify(g.data));
  const c = recibidos.at(-1);
  assert.equal(c.Receiver.Rfc, 'XAXX010101000');
  assert.equal(c.Receiver.Name, 'PUBLICO EN GENERAL');
  assert.equal(c.Receiver.TaxZipCode, c.ExpeditionPlace);
  assert.deepEqual(c.GlobalInformation, { Periodicity: '01', Months: hoy.slice(5, 7), Year: hoy.slice(0, 4) });
  assert.equal(c.Items.length, previa.num_ventas);
  assert.ok(c.Items.every((i) => i.ProductCode === '01010101' && i.UnitCode === 'ACT' && i.Quantity === 1 && i.Description === 'Venta'));
  assert.ok(c.Items.some((i) => i.IdentificationNumber === String(v1.folio)));
  // Ya no hay nada pendiente ese día y no se puede facturar sola una venta que está en la global
  assert.equal((await api('adm', 'GET', `/facturas/global/previa?periodicidad=01&fecha=${hoy}`)).data.num_ventas, 0);
  const sola = await api('caj', 'POST', `/ventas/${v1.id_venta}/solicitud-factura`, datosFiscales);
  assert.equal(sola.status, 409);
  assert.match(sola.data.error, /motivo 04/);
  assert.equal((await api('adm', 'POST', `/ventas/${v1.id_venta}/cancelar`)).status, 409);
  // Cancelar la global con el motivo 04 libera las ventas: se factura la del cliente y se reemite la global sin ella
  const cg = await api('adm', 'POST', `/facturas/global/${g.data.id_factura_global}/cancelar`, { motivo: '04' });
  assert.equal(cg.status, 200, JSON.stringify(cg.data));
  assert.equal(cancelaciones.at(-1).motive, '04');
  assert.equal((await api('caj', 'POST', `/ventas/${v1.id_venta}/solicitud-factura`, datosFiscales)).status, 201);
  const g2 = await api('adm', 'POST', '/facturas/global', { periodicidad: '01', fecha: hoy });
  assert.equal(g2.status, 201);
  assert.ok(!recibidos.at(-1).Items.some((i) => i.IdentificationNumber === String(v1.folio)));
  const lista = (await api('adm', 'GET', '/facturas/global')).data;
  assert.deepEqual(lista.slice(0, 2).map((x) => x.estado), ['timbrada', 'cancelada']);
});

test('si el PAC rechaza la factura se corrigen los datos; al refacturar no queda el motivo de la cancelación anterior', async () => {
  const v = (await api('caj', 'POST', '/ventas', { id_cliente: clientePrueba, partidas: [{ id_producto: prod, cantidad: 1 }] })).data.venta;
  await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, { ...datosFiscales, rfc: 'XYZ010101AB1' });
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`)).status, 502);
  assert.equal((await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data.estado_cfdi, 'error');
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales)).status, 201);
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`)).status, 200);
  await api('adm', 'POST', `/ventas/${v.id_venta}/factura/cancelar`, { motivo: '02' });
  await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales);
  await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`);
  const sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  assert.equal(sf.estado_cfdi, 'timbrada');
  assert.equal(sf.motivo_cancelacion, null);
  assert.ok(sf.uuid_cancelado);
});


test('la factura timbrada se envía por correo desde Facturama al correo del cliente', async () => {
  const v = (await api('caj', 'POST', '/ventas', { id_cliente: clientePrueba, partidas: [{ id_producto: prod, cantidad: 1 }] })).data.venta;
  await api('caj', 'POST', `/ventas/${v.id_venta}/solicitud-factura`, datosFiscales);
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/enviar`, { email: 'cliente@pruebas.com' })).status, 409);
  await api('caj', 'POST', `/ventas/${v.id_venta}/factura/timbrar`);
  assert.equal((await api('caj', 'POST', `/ventas/${v.id_venta}/factura/enviar`, { email: 'no-es-correo' })).status, 400);
  const r = await api('caj', 'POST', `/ventas/${v.id_venta}/factura/enviar`, { email: 'cliente@pruebas.com' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const sf = (await api('caj', 'GET', `/ventas/${v.id_venta}/factura`)).data;
  const enviado = correosPac.at(-1);
  assert.equal(enviado.CfdiType, 'issuedLite');
  assert.equal(enviado.CfdiId, sf.id_cfdi_pac);
  assert.equal(enviado.Email, 'cliente@pruebas.com');
});

test('la cotización se descarga en PDF y se envía por correo con el PDF adjunto', async () => {
  const correo = require('../src/services/correo');
  const cot = (await api('caj', 'POST', '/cotizaciones', { id_cliente: clientePrueba, partidas: [{ id_producto: prod, cantidad: 3 }] })).data;
  const id = cot.id_cotizacion || cot.cotizacion?.id_cotizacion;
  const pdf = await api('caj', 'GET', `/cotizaciones/${id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
  const antes = process.env.SMTP_HOST;
  delete process.env.SMTP_HOST;
  assert.equal((await api('caj', 'POST', `/cotizaciones/${id}/enviar`, { email: 'compras@escuela.mx' })).status, 503);
  process.env.SMTP_HOST = 'json';
  try {
    assert.equal((await api('caj', 'POST', `/cotizaciones/${id}/enviar`, { email: 'mal' })).status, 400);
    const r = await api('caj', 'POST', `/cotizaciones/${id}/enviar`, { email: 'compras@escuela.mx' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const m = correo.enviados.at(-1);
    assert.equal(m.to[0].address, 'compras@escuela.mx');
    assert.match(m.subject, /Cotización \d+/);
    assert.equal(m.attachments[0].contentType, 'application/pdf');
  } finally {
    if (antes === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = antes;
  }
});
