// Pantalla de captura (carátula) del capturista: venta directa o cotización
requerirSesion();

const $ = (id) => document.getElementById(id);
const estado = {
  cliente: null,          // { id_cliente, codigo, nombre, porcentaje_descuento }
  partidas: [],           // { id_producto, codigo, nombre, precio_unitario, existencia, cantidad }
  pct: 0,                 // descuento del cliente (fijo: lo asigna el administrador)
  productos: [],          // catálogo completo de la papelería
  categoria: '',          // filtro de categoría del catálogo
  idCotizacion: null,     // si se está editando una cotización
};
const modales = {
  buscar: new bootstrap.Modal($('modal-buscar-cliente')),
  nuevo: new bootstrap.Modal($('modal-nuevo-cliente')),
  listo: new bootstrap.Modal($('modal-listo')),
  productos: new bootstrap.Modal($('modal-productos')),
};
const r2 = (n) => Math.round(n * 100) / 100;

// ---------------- Cliente ----------------
function ponerCliente(c, pct) {
  estado.cliente = c;
  estado.pct = pct !== undefined ? Number(pct) : Number(c.porcentaje_descuento);
  const pctCli = Number(c.porcentaje_descuento);
  $('cliente-info').innerHTML = `<strong class="d-block text-truncate">${esc(c.nombre)}</strong>
    <small class="text-muted">${esc(c.codigo)}${c.rfc ? ' · RFC ' + esc(c.rfc) : ''}${pctCli > 0 ? ` · <span class="text-success fw-semibold">${pctCli}% de descuento</span>` : ''}</small>`;
  pintar();
}

async function cargarClientePorCodigo(codigo) {
  try {
    ponerCliente(await API.get(`/clientes/codigo/${encodeURIComponent(codigo)}`));
  } catch (err) {
    avisarError(err);
  }
}

async function buscarClientes() {
  const q = $('q-cliente').value.trim();
  const lista = await API.get('/clientes' + (q ? `?buscar=${encodeURIComponent(q)}` : ''));
  $('lista-clientes').innerHTML = lista.map((c) => `
    <button class="list-group-item list-group-item-action d-flex justify-content-between align-items-center" data-codigo="${esc(c.codigo)}">
      <span><strong>${esc(c.nombre)}</strong><br><small class="text-muted">${esc(c.codigo)}${c.telefono ? ' · ' + esc(c.telefono) : ''}</small></span>
      <span class="badge text-bg-${Number(c.porcentaje_descuento) > 0 ? 'success' : 'light'}">${Number(c.porcentaje_descuento)}%</span>
    </button>`).join('') || '<p class="text-muted">Sin resultados</p>';
}
$('btn-buscar-cliente').addEventListener('click', () => { modales.buscar.show(); buscarClientes(); setTimeout(() => $('q-cliente').focus(), 300); });
$('q-cliente').addEventListener('input', buscarClientes);
$('lista-clientes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-codigo]');
  if (!b) return;
  modales.buscar.hide();
  cargarClientePorCodigo(b.dataset.codigo);
});

// El cajero solo elige el cliente (Cambiar); registrar clientes nuevos lo hace el administrador
if (ES_ADMIN()) $('btn-nuevo-cliente').addEventListener('click', () => { $('form-cliente').reset(); modales.nuevo.show(); });
else $('btn-nuevo-cliente').remove();
$('form-cliente').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const datos = Object.fromEntries(new FormData(e.target));
    const r = await API.post('/clientes', datos);
    modales.nuevo.hide();
    avisar(`Cliente registrado con código ${r.codigo}`);
    cargarClientePorCodigo(r.codigo);
  } catch (err) { avisarError(err); }
});

// ---------------- Productos ----------------
// Como en los puntos de venta comerciales: un solo buscador arriba. El lector de código de barras
// "teclea" el código y Enter; al escribir un nombre aparecen sugerencias (flechas + Enter o clic).
// El catálogo completo está en el botón "Productos" (F3), igual que "Elegir cliente".
async function cargarCatalogo() {
  estado.productos = await API.get('/productos');
  const cats = [...new Set(estado.productos.map((p) => p.clasificacion))].sort();
  $('categorias').innerHTML = ['', ...cats].map((c) => `<button class="btn btn-sm ${c === estado.categoria ? 'btn-primary' : 'btn-outline-secondary'}" data-cat="${esc(c)}">${c ? esc(c) : 'Todas'}</button>`).join('');
  pintarCatalogo();
}

function enLista(id) {
  return estado.partidas.find((p) => p.id_producto === id)?.cantidad || 0;
}

const coincide = (p, q) => !q || p.nombre.toLowerCase().includes(q) || p.codigo.toLowerCase().includes(q);

function pintarCatalogo() {
  const q = $('q-producto').value.trim().toLowerCase();
  const lista = estado.productos.filter((p) => (!estado.categoria || p.clasificacion === estado.categoria) && coincide(p, q));
  $('conteo-productos').textContent = `${lista.length} de ${estado.productos.length}`;
  // Como en los puntos de venta con pantalla táctil: mosaicos con foto, nombre, precio y existencia
  $('catalogo').innerHTML = lista.map((p) => {
    const lleva = enLista(p.id_producto);
    const agotado = p.existencia <= 0;
    const bajo = !agotado && p.existencia <= p.existencia_minima;
    return `<button type="button" class="mosaico ${agotado ? 'agotado' : ''} ${lleva ? 'lleva' : ''}" data-id="${p.id_producto}" ${agotado ? 'disabled' : ''}
        title="${esc(p.codigo)} · ${esc(p.nombre)}">
      ${lleva ? `<span class="badge text-bg-primary mosaico-cant">${lleva}</span>` : ''}
      ${fotoProducto(p, 'mosaico-foto')}
      <span class="mosaico-nombre">${esc(p.nombre)}</span>
      <span class="d-flex justify-content-between align-items-end w-100">
        <span class="money fw-semibold">${dinero(p.precio_venta)}</span>
        <small class="${agotado ? 'text-danger' : bajo ? 'text-warning-emphasis' : 'text-muted'}">${agotado ? 'Agotado' : `${p.existencia} pzas`}</small>
      </span>
    </button>`;
  }).join('') || '<div class="text-center text-muted py-5 w-100">Ningún producto coincide</div>';
  $('productos-en-venta').textContent = estado.partidas.length;
}

function agregar(prod, cantidad = 1) {
  const ya = estado.partidas.find((p) => p.id_producto === prod.id_producto);
  if (ya) ya.cantidad += cantidad;
  else estado.partidas.push({
    id_producto: prod.id_producto, codigo: prod.codigo, nombre: prod.nombre,
    precio_unitario: Number(prod.precio_venta ?? prod.precio_unitario), existencia: prod.existencia, cantidad,
  });
  estado.ultimo = prod.id_producto;
  pintar();
}

// Catálogo completo (F3)
function abrirCatalogo() {
  $('q-producto').value = $('buscar-producto').value.trim();
  ocultarSugerencias();
  pintarCatalogo();
  modales.productos.show();
  setTimeout(() => $('q-producto').focus(), 300);
}
$('btn-catalogo').addEventListener('click', abrirCatalogo);
$('modal-productos').addEventListener('hidden.bs.modal', () => { $('buscar-producto').value = ''; $('buscar-producto').focus(); });
$('catalogo').addEventListener('click', (e) => {
  const t = e.target.closest('[data-id]');
  if (!t || t.classList.contains('agotado')) return;
  agregar(estado.productos.find((p) => p.id_producto === Number(t.dataset.id)));
});
$('categorias').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  estado.categoria = b.dataset.cat;
  $('categorias').querySelectorAll('[data-cat]').forEach((x) => x.className = `btn btn-sm ${x === b ? 'btn-primary' : 'btn-outline-secondary'}`);
  pintarCatalogo();
});
$('q-producto').addEventListener('input', pintarCatalogo);
$('q-producto').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const q = e.target.value.trim().toLowerCase();
  const visibles = estado.productos.filter((p) => (!estado.categoria || p.clasificacion === estado.categoria) && coincide(p, q) && p.existencia > 0);
  const prod = visibles.find((p) => p.codigo.toLowerCase() === q) || (visibles.length === 1 ? visibles[0] : null);
  if (prod) { agregar(prod); e.target.value = ''; pintarCatalogo(); }
});

// Buscador principal con sugerencias
let sugeridos = [];
let marcado = 0;
function ocultarSugerencias() { $('sugerencias').classList.add('d-none'); sugeridos = []; }
function pintarSugerencias() {
  const q = $('buscar-producto').value.trim().toLowerCase();
  if (q.length < 2) return ocultarSugerencias();
  // Primero los que empiezan con lo escrito (código o nombre), luego los que lo contienen
  const empieza = (p) => p.codigo.toLowerCase().startsWith(q) || p.nombre.toLowerCase().startsWith(q);
  // (los agotados al final, y la selección empieza en el primero que sí hay)
  const peso = (p) => (p.existencia > 0 ? 2 : 0) + (empieza(p) ? 1 : 0);
  sugeridos = estado.productos.filter((p) => coincide(p, q)).sort((a, b) => peso(b) - peso(a)).slice(0, 8);
  marcado = Math.max(0, sugeridos.findIndex((p) => p.existencia > 0));
  $('sugerencias').innerHTML = sugeridos.map((p, i) => `<button type="button" class="list-group-item list-group-item-action d-flex align-items-center gap-2 ${i === marcado ? 'active' : ''}" data-i="${i}" ${p.existencia <= 0 ? 'disabled' : ''}>
      ${fotoProducto(p, 'chica')}<span class="flex-fill"><span class="fw-semibold">${esc(p.nombre)}</span><br><small class="${i === marcado ? '' : 'text-muted'}">${esc(p.codigo)} · ${p.existencia <= 0 ? 'Agotado' : `${p.existencia} en existencia`}</small></span>
      <span class="money">${dinero(p.precio_venta)}</span></button>`).join('')
    || `<div class="list-group-item text-muted">Ningún producto coincide. <a href="#" id="sug-catalogo">Ver todos los productos</a></div>`;
  $('sugerencias').classList.remove('d-none');
}
function marcar(dir) {
  // Avanza (dir = 1) o retrocede (-1) saltando los agotados
  for (let k = 0; k < sugeridos.length; k++) {
    marcado = (marcado + dir + sugeridos.length) % sugeridos.length;
    if (sugeridos[marcado].existencia > 0) break;
  }
  $('sugerencias').querySelectorAll('[data-i]').forEach((b, k) => {
    b.classList.toggle('active', k === marcado);
    b.querySelector('small').classList.toggle('text-muted', k !== marcado);
  });
}
function elegirSugerido(prod) {
  if (!prod || prod.existencia <= 0) return;
  agregar(prod);
  $('buscar-producto').value = '';
  ocultarSugerencias();
  $('buscar-producto').focus();
}
$('buscar-producto').addEventListener('input', pintarSugerencias);
$('buscar-producto').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' && sugeridos.length) { e.preventDefault(); marcar(1); }
  if (e.key === 'ArrowUp' && sugeridos.length) { e.preventDefault(); marcar(-1); }
  if (e.key === 'Escape') ocultarSugerencias();
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const q = e.target.value.trim().toLowerCase();
  if (!q) return;
  // Código exacto (lector de código de barras): se agrega directo
  const exacto = estado.productos.find((p) => p.codigo.toLowerCase() === q);
  if (exacto) {
    if (exacto.existencia <= 0) { avisar(`${exacto.nombre} está agotado`, 'warning'); return; }
    return elegirSugerido(exacto);
  }
  if (sugeridos.length) return elegirSugerido(sugeridos[marcado]);
  avisar(`No hay un producto con "${e.target.value.trim()}"`, 'warning');
});
$('sugerencias').addEventListener('mousedown', (e) => {
  e.preventDefault(); // que el buscador no pierda el foco antes del clic
  if (e.target.id === 'sug-catalogo') return abrirCatalogo();
  const b = e.target.closest('[data-i]');
  if (b) elegirSugerido(sugeridos[b.dataset.i]);
});
$('buscar-producto').addEventListener('blur', () => setTimeout(ocultarSugerencias, 150));

// Cambiar cantidad (escribiendo o con − / +) o quitar un producto de la lista
$('partidas').addEventListener('change', (e) => {
  if (!e.target.matches('.cantidad')) return;
  const p = estado.partidas[e.target.dataset.i];
  const n = parseInt(e.target.value, 10);
  if (n > 0) p.cantidad = n; else estado.partidas.splice(e.target.dataset.i, 1);
  pintar();
});
$('partidas').addEventListener('click', (e) => {
  const b = e.target.closest('[data-quitar]');
  const m = e.target.closest('[data-mas]');
  if (m) {
    const p = estado.partidas[m.dataset.i];
    p.cantidad += Number(m.dataset.mas);
    if (p.cantidad <= 0) estado.partidas.splice(m.dataset.i, 1);
    pintar();
  }
  if (!b) return;
  estado.partidas.splice(b.dataset.quitar, 1);
  pintar();
});

// ---------------- Totales ----------------
// El descuento es el que el administrador asignó al cliente: se muestra pero no se puede cambiar.
function pintar() {
  $('partidas').innerHTML = estado.partidas.map((p, i) => {
    const falta = p.cantidad > p.existencia;
    const prod = estado.productos.find((x) => x.id_producto === p.id_producto) || p;
    return `<tr class="${falta ? 'table-warning' : ''} ${p.id_producto === estado.ultimo ? 'recien' : ''}">
      <td><div class="d-flex align-items-center gap-2">${fotoProducto(prod, 'chica')}<div>
        <span class="fw-semibold">${esc(p.nombre)}</span><br><small class="text-muted">${esc(p.codigo)}</small>
        ${falta ? `<small class="text-danger"> · solo hay ${p.existencia} pzas</small>` : ''}</div></div></td>
      <td class="money">${dinero(p.precio_unitario)}</td>
      <td><div class="input-group input-group-sm cantidad-grupo mx-auto">
        <button class="btn btn-outline-secondary" data-mas="-1" data-i="${i}" title="Una menos">−</button>
        <input type="number" min="0" class="form-control text-center cantidad" data-i="${i}" value="${p.cantidad}">
        <button class="btn btn-outline-secondary" data-mas="1" data-i="${i}" title="Una más">+</button></div></td>
      <td class="money fw-semibold">${dinero(p.precio_unitario * p.cantidad)}</td>
      <td class="text-end"><button class="btn btn-sm btn-link text-danger" data-quitar="${i}" title="Quitar"><i class="bi bi-x-circle"></i></button></td>
    </tr>`;
  }).join('') || `<tr><td colspan="5" class="ticket-vacio"><i class="bi bi-upc-scan"></i>
      <div class="fw-semibold">Escanea un código o busca un producto</div>
      <div class="small">o presiona <kbd>F3</kbd> para ver todos los productos</div></td></tr>`;
  const piezas = estado.partidas.reduce((s, p) => s + p.cantidad, 0);
  $('conteo-articulos').textContent = `${estado.partidas.length} producto${estado.partidas.length === 1 ? '' : 's'} · ${piezas} pieza${piezas === 1 ? '' : 's'}`;

  const subtotal = r2(estado.partidas.reduce((s, p) => s + p.precio_unitario * p.cantidad, 0));
  const descuento = r2(subtotal * estado.pct / 100);
  $('t-subtotal').textContent = dinero(subtotal);
  $('t-pct').innerHTML = `<i class="bi bi-lock-fill"></i> ${estado.pct}%`;
  $('t-descuento').textContent = '-' + dinero(descuento);
  $('t-total').textContent = dinero(subtotal - descuento);
  estado.total = r2(subtotal - descuento);
  actualizarCambio();
  $('faltantes').classList.add('d-none');
  if (estado.productos.length) pintarCatalogo();
}

// ---------------- Cobro en efectivo ----------------
// Botones con los billetes con que normalmente paga el cliente (solo los que alcanzan para el total)
function pagosRapidos() {
  const total = estado.total || 0;
  const billetes = [20, 50, 100, 200, 500, 1000].filter((b) => b > total).slice(0, 4);
  $('pagos-rapidos').innerHTML = total > 0
    ? `<button type="button" class="btn btn-sm btn-outline-success" data-pago="${total}">Exacto</button>`
      + billetes.map((b) => `<button type="button" class="btn btn-sm btn-outline-secondary" data-pago="${b}">${dinero(b).replace('.00', '')}</button>`).join('')
    : '';
}
$('pagos-rapidos').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pago]');
  if (!b) return;
  $('pago-con').value = b.dataset.pago;
  actualizarCambio();
});

function actualizarCambio() {
  const efectivo = $('metodo').value === 'efectivo';
  $('cobro').classList.toggle('d-none', !efectivo);
  pagosRapidos();
  const pago = Number($('pago-con').value);
  const cambio = pago - (estado.total || 0);
  const el = $('t-cambio');
  if (!$('pago-con').value) { el.textContent = dinero(0); el.className = 'fs-4 fw-bold money'; return; }
  el.textContent = cambio >= 0 ? dinero(cambio) : `Faltan ${dinero(-cambio)}`;
  el.className = `fs-4 fw-bold money ${cambio >= 0 ? 'text-success' : 'text-danger'}`;
}
$('pago-con').addEventListener('input', actualizarCambio);
$('metodo').addEventListener('change', actualizarCambio);
// Botones de forma de pago (un toque en lugar de abrir una lista)
function ponerMetodo(valor) {
  $('metodo').value = valor;
  $('formas-pago').querySelectorAll('[data-metodo]').forEach((b) => b.classList.toggle('active', b.dataset.metodo === valor));
  actualizarCambio();
}
$('formas-pago').addEventListener('click', (e) => {
  const b = e.target.closest('[data-metodo]');
  if (b) ponerMetodo(b.dataset.metodo);
});
$('para-recoger').addEventListener('change', (e) => { $('entrega').value = e.target.checked ? 'recoger' : 'mostrador'; });

// ---------------- Guardar ----------------
function cuerpo() {
  if (!estado.cliente) throw new Error('Selecciona un cliente');
  if (!estado.partidas.length) throw new Error('Agrega al menos un producto');
  return {
    id_cliente: estado.cliente.id_cliente,
    partidas: estado.partidas.map((p) => ({ id_producto: p.id_producto, cantidad: p.cantidad })),
  };
}

function mostrarFaltantes(err) {
  if (!err.faltantes) return avisarError(err);
  $('faltantes').innerHTML = `<strong>No hay existencia suficiente:</strong><ul class="mb-1">
    ${err.faltantes.map((f) => `<li>${esc(f.nombre)}: pidió ${f.solicitado}, hay ${f.existencia}</li>`).join('')}</ul>
    Ajusta la cantidad o quita el producto. ${estado.idCotizacion ? '' : 'También puedes guardarlo como cotización.'}`;
  $('faltantes').classList.remove('d-none');
}

function listo(titulo, detalle, url) {
  $('listo-titulo').textContent = titulo;
  $('listo-detalle').textContent = detalle;
  $('listo-imprimir').href = url;
  modales.listo.show();
}

// ---------------- Caja ----------------
// Sin caja abierta no se puede vender: el botón lo indica y al presionarlo pide abrirla.
estado.caja = null;
document.addEventListener('caja', (e) => {
  estado.caja = e.detail;
  const abierta = e.detail.abierta;
  $('aviso-caja').classList.toggle('d-none', abierta);
  $('aviso-caja-vieja').classList.toggle('d-none', !(abierta && e.detail.de_otro_dia));
  if (!estado.idCotizacion) $('btn-venta').querySelector('span').textContent = abierta ? 'Cobrar' : 'Abrir caja para cobrar';
  $('btn-venta').classList.toggle('btn-success', abierta);
  $('btn-venta').classList.toggle('btn-outline-success', !abierta);
});
$('btn-abrir-caja').addEventListener('click', () => abrirCaja());

async function registrarVenta() {
  if (estado.caja && !estado.caja.abierta) { abrirCaja(); return; }
  try {
    const body = { ...cuerpo(), ...formaDePago($('metodo').value), tipo_entrega: $('entrega').value };
    if (body.metodo_pago === 'efectivo' && $('pago-con').value) body.pago_con = Number($('pago-con').value);
    let idVenta;
    if (estado.idCotizacion) {
      // Primero guarda los cambios de la cotización y luego la convierte
      await API.put(`/cotizaciones/${estado.idCotizacion}`, body);
      const r = await API.post(`/cotizaciones/${estado.idCotizacion}/convertir`, body);
      idVenta = r.id_venta;
    } else {
      idVenta = (await API.post('/ventas', body)).venta.id_venta;
    }
    const v = await API.get(`/ventas/${idVenta}`);
    const recoger = body.tipo_entrega === 'recoger';
    listo(`Venta folio ${v.folio} registrada`,
      `Total ${dinero(v.total)}${v.cambio !== null && v.cambio !== undefined ? ` · Pagó con ${dinero(v.pago_con)} · Cambio ${dinero(v.cambio)}` : ''}${recoger ? ' · Pedido pendiente de entrega' : ''}`,
      `/nota.html?tipo=venta&id=${idVenta}`);
    refrescarCaja().catch(() => {});
  } catch (err) {
    if (err.caja_cerrada) { avisar(err.message, 'warning'); refrescarCaja().then(() => abrirCaja()); return; }
    mostrarFaltantes(err);
  }
}

async function guardarCotizacion() {
  try {
    const body = cuerpo();
    const r = estado.idCotizacion
      ? await API.put(`/cotizaciones/${estado.idCotizacion}`, body)
      : await API.post('/cotizaciones', body);
    const c = r.cotizacion;
    listo(`Cotización folio ${c.folio} ${estado.idCotizacion ? 'actualizada' : 'guardada'}`,
      `Total ${dinero(c.total)} · Vigente hasta ${fechaCorta(c.vigencia)}`, `/nota.html?tipo=cotizacion&id=${c.id_cotizacion}`);
  } catch (err) { avisarError(err); }
}

function limpiar() {
  if (estado.idCotizacion) { location.href = '/venta.html'; return; }
  estado.partidas = [];
  estado.ultimo = null;
  ponerMetodo('efectivo');
  $('pago-con').value = '';
  $('entrega').value = 'mostrador';
  $('para-recoger').checked = false;
  $('buscar-producto').value = '';
  $('buscar-producto').focus();
  cargarClientePorCodigo('PG');
  cargarCatalogo().catch(avisarError); // las existencias cambiaron con la venta
}

$('btn-venta').addEventListener('click', registrarVenta);
$('btn-cotizacion').addEventListener('click', guardarCotizacion);
$('btn-limpiar').addEventListener('click', () => {
  if (estado.partidas.length && !confirm('¿Descartar la captura actual?')) return;
  limpiar();
});
$('listo-nueva').addEventListener('click', () => { modales.listo.hide(); estado.idCotizacion ? (location.href = '/venta.html') : limpiar(); });
// Atajos de teclado (como en los puntos de venta de mostrador)
document.addEventListener('keydown', (e) => {
  const hayModal = document.querySelector('.modal.show');
  if (e.key === 'F1') { e.preventDefault(); if (!hayModal) $('buscar-producto').focus(); }
  if (e.key === 'F3') { e.preventDefault(); if (!hayModal) abrirCatalogo(); }
  if (e.key === 'F6') { e.preventDefault(); if (!hayModal) $('btn-buscar-cliente').click(); }
  if (e.key === 'F2') { e.preventDefault(); if (!hayModal) registrarVenta(); }
  if (e.key === 'F4') { e.preventDefault(); if (!hayModal) guardarCotizacion(); }
});

// ---------------- Inicio ----------------
(async () => {
  try {
    await cargarCatalogo();
    const id = new URLSearchParams(location.search).get('cotizacion');
    if (id) {
      const c = await API.get(`/cotizaciones/${id}`);
      if (c.estado !== 'vigente') {
        avisar(`La cotización folio ${c.folio} está ${c.estado} y ya no se puede editar`, 'warning');
        return cargarClientePorCodigo('PG');
      }
      estado.idCotizacion = c.id_cotizacion;
      $('num-cot').textContent = c.folio;
      $('banner-cotizacion').classList.remove('d-none');
      $('btn-venta').querySelector('span').textContent = 'Convertir en venta';
      $('btn-cotizacion').querySelector('span').textContent = 'Guardar cambios';
      estado.partidas = c.partidas.map((p) => ({ ...p, precio_unitario: Number(p.precio_unitario) }));
      ponerCliente(await API.get(`/clientes/${c.id_cliente}`));
    } else {
      await cargarClientePorCodigo('PG');
    }
    // Al entrar a la captura con la caja cerrada, se pide la apertura (fondo inicial)
    const caja = await estadoCaja();
    if (!caja.abierta) abrirCaja({ obligatorio: true });
  } catch (err) { avisarError(err); }
})();
