// Funciones compartidas por todas las pantallas del sistema CRCASA
const API = {
  token: () => localStorage.getItem('token'),
  usuario: () => JSON.parse(localStorage.getItem('usuario') || 'null'),

  async request(url, opciones = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opciones.headers || {}) };
    if (API.token()) headers.Authorization = `Bearer ${API.token()}`;
    const body = opciones.body && typeof opciones.body !== 'string' ? JSON.stringify(opciones.body) : opciones.body;
    const res = await fetch('/api' + url, { ...opciones, headers, body });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.startsWith('/auth/login')) {
      API.cerrarSesion();
      throw new Error('Tu sesión expiró');
    }
    if (!res.ok) {
      const err = new Error(data.error || 'Error inesperado');
      Object.assign(err, data, { status: res.status });
      throw err;
    }
    return data;
  },
  get: (url) => API.request(url),
  post: (url, body = {}) => API.request(url, { method: 'POST', body }),
  put: (url, body) => API.request(url, { method: 'PUT', body }),
  del: (url) => API.request(url, { method: 'DELETE' }),

  // Descarga un archivo generado por el servidor (Excel, PDF, XML) con la sesión del empleado
  async descargar(url) {
    const res = await fetch('/api' + url, { headers: { Authorization: `Bearer ${API.token()}` } });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'No se pudo generar el archivo');
    }
    const nombre = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'archivo';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  guardarSesion({ token, usuario }) {
    localStorage.setItem('token', token);
    localStorage.setItem('usuario', JSON.stringify(usuario));
  },
  cerrarSesion() {
    localStorage.removeItem('token');
    localStorage.removeItem('usuario');
    location.href = '/';
  },
};

const ES_ADMIN = () => ['administrador', 'soporte'].includes(API.usuario()?.rol);

// Menú lateral según el rol del empleado, en tres grupos (como los puntos de venta comerciales):
// lo del mostrador arriba, los catálogos en medio y la administración abajo.
const T = ['capturista', 'administrador', 'soporte'];
const A = ['administrador', 'soporte'];
const MENU = [
  { grupo: 'Mostrador' },
  { href: '/venta.html', texto: 'Vender', icono: 'cart3', roles: T, atajo: 'F1' },
  { href: '/cotizaciones.html', texto: 'Cotizaciones', icono: 'file-earmark-text', roles: T },
  { href: '/ventas.html', texto: 'Ventas', icono: 'receipt', roles: T },
  { href: '/corte.html', texto: 'Mi caja', icono: 'cash-stack', roles: T },
  { grupo: 'Catálogos' },
  { href: '/productos.html', texto: 'Productos', icono: 'box-seam', roles: T },
  { href: '/clientes.html', texto: 'Clientes', icono: 'people', roles: T },
  { href: '/proveedores.html', texto: 'Proveedores', icono: 'building', roles: A },
  { grupo: 'Administración', roles: A },
  { href: '/panel.html', texto: 'Resumen del día', icono: 'speedometer2', roles: A },
  { href: '/compras.html', texto: 'Compras', icono: 'truck', roles: A },
  { href: '/facturacion.html', texto: 'Facturación', icono: 'file-earmark-ruled', roles: A },
  { href: '/reportes.html', texto: 'Reportes', icono: 'bar-chart', roles: A },
  { href: '/bitacora.html', texto: 'Bitácora', icono: 'journal-text', roles: A },
  { href: '/usuarios.html', texto: 'Usuarios', icono: 'person-gear', roles: ['soporte'] },
  { href: '/papelerias.html', texto: 'Papelerías', icono: 'shop', roles: ['soporte'] },
];

const ETIQUETA_ROL = { capturista: 'Capturista', administrador: 'Administrador', soporte: 'Soporte técnico' };

// Llamar al inicio de cada pantalla: revisa sesión y permisos, y pinta el menú
function requerirSesion(roles) {
  const u = API.usuario();
  if (!u || !API.token()) { location.href = '/'; throw new Error('Sin sesión'); }
  if (roles && !roles.includes(u.rol)) { location.href = '/venta.html'; throw new Error('Sin permiso'); }
  const nav = document.getElementById('nav');
  if (nav) {
    const visibles = MENU.filter((m) => !m.roles || m.roles.includes(u.rol));
    const items = visibles.map((m) => m.grupo
      ? `<div class="menu-grupo">${m.grupo}</div>`
      : `<a class="menu-item ${location.pathname === m.href ? 'activo' : ''}" href="${m.href}"><i class="bi bi-${m.icono}"></i><span>${m.texto}</span>${m.atajo ? `<kbd>${m.atajo}</kbd>` : ''}</a>`).join('');
    const iniciales = u.nombre.split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
    document.body.classList.add('con-menu');
    nav.innerHTML = `
      <aside class="menu-lateral no-print" id="menu-lateral">
        <a class="menu-marca" href="/venta.html"><i class="bi bi-shop-window"></i> CRCASA</a>
        ${u.rol === 'soporte'
          ? `<select id="cambiar-papeleria" class="form-select form-select-sm menu-papeleria" title="Papelería con la que trabajas"><option>${esc(u.papeleria || 'Selecciona papelería')}</option></select>`
          : `<div class="menu-papeleria text-truncate" title="${esc(u.papeleria || '')}"><i class="bi bi-geo-alt"></i> ${esc(u.papeleria || '')}</div>`}
        <nav class="menu-items">${items}</nav>
        <div class="dropup menu-usuario">
          <button class="btn w-100 text-start d-flex align-items-center gap-2" data-bs-toggle="dropdown">
            <span class="avatar">${esc(iniciales)}</span>
            <span class="text-truncate"><span class="d-block text-truncate">${esc(u.nombre)}</span><small>${ETIQUETA_ROL[u.rol]}</small></span>
            <i class="bi bi-three-dots-vertical ms-auto"></i></button>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item" href="#" id="menu-password"><i class="bi bi-key"></i> Cambiar mi contraseña</a></li>
            <li><hr class="dropdown-divider"></li>
            <li><a class="dropdown-item" href="#" onclick="API.cerrarSesion()"><i class="bi bi-box-arrow-right"></i> Salir</a></li>
          </ul>
        </div>
      </aside>
      <div class="menu-fondo no-print" id="menu-fondo"></div>
      <header class="barra-superior no-print">
        <button class="btn btn-sm btn-light d-lg-none" id="btn-menu" title="Menú"><i class="bi bi-list fs-5"></i></button>
        <span class="barra-titulo">${new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        ${u.id_papeleria ? '<a id="estado-caja" href="/corte.html" class="btn btn-sm btn-outline-secondary ms-auto" title="Estado de tu caja"><i class="bi bi-cash-stack"></i> Caja…</a>' : ''}
      </header>`;
    const abrirMenu = (si) => document.body.classList.toggle('menu-abierto', si);
    document.getElementById('btn-menu').addEventListener('click', () => abrirMenu(true));
    document.getElementById('menu-fondo').addEventListener('click', () => abrirMenu(false));
    if (u.rol === 'soporte') prepararCambioPapeleria(u);
    document.getElementById('menu-password').addEventListener('click', (e) => { e.preventDefault(); abrirCambioPassword(); });
    if (u.id_papeleria) refrescarCaja().catch(() => {});
    // F1 en cualquier pantalla lleva a vender (en la pantalla de venta, F1 enfoca el buscador)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'F1' && location.pathname !== '/venta.html') { e.preventDefault(); location.href = '/venta.html'; }
    });
  }
  return u;
}

// ---------- Caja del empleado (apertura, estado y corte) ----------
// Estado de la caja que comparten el menú y las pantallas. refrescarCaja() lo vuelve a pedir al servidor.
let _caja = null;
async function refrescarCaja() {
  _caja = API.get('/caja');
  const c = await _caja;
  const b = document.getElementById('estado-caja');
  if (b) {
    b.className = `btn btn-sm ms-auto ${c.abierta ? (c.de_otro_dia ? 'btn-warning' : 'btn-outline-success') : 'btn-outline-warning'}`;
    b.innerHTML = c.abierta
      ? `<i class="bi bi-unlock"></i> Caja abierta · ${dinero(c.efectivo_esperado)}`
      : '<i class="bi bi-lock"></i> Caja cerrada';
    b.title = c.abierta
      ? `Abierta desde ${fecha(c.abierto_en)}. Efectivo que debería haber: ${dinero(c.efectivo_esperado)}${c.de_otro_dia ? '. ¡Es de otro día: haz tu corte!' : ''}`
      : 'Abre tu caja para poder registrar ventas';
  }
  document.dispatchEvent(new CustomEvent('caja', { detail: c }));
  return c;
}
const estadoCaja = () => _caja || refrescarCaja();

// Contador de efectivo: el empleado puede anotar cuántos billetes y monedas tiene de cada uno
// (el total se calcula solo) o escribir directamente el total.
const DENOMINACIONES = [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5];
function contadorEfectivo(cont, { nombre = 'efectivo', alCambiar } = {}) {
  const etiqueta = (d) => (d >= 20 ? `$${d}` : d === 0.5 ? '50¢' : `$${d}`);
  cont.innerHTML = `
    <div class="input-group input-group-lg mb-2">
      <span class="input-group-text">$</span>
      <input type="number" min="0" step="0.5" class="form-control text-end fw-bold contador-total" name="${nombre}" placeholder="0.00" required>
    </div>
    <button type="button" class="btn btn-link btn-sm p-0 mb-2 contador-toggle"><i class="bi bi-calculator"></i> Contar por billetes y monedas</button>
    <div class="contador-denoms d-none">
      <div class="row g-1">${DENOMINACIONES.map((d) => `
        <div class="col-6 col-sm-4"><div class="input-group input-group-sm">
          <span class="input-group-text denom ${d >= 20 ? 'billete' : 'moneda'}">${etiqueta(d)}</span>
          <input type="number" min="0" step="1" class="form-control text-end" data-den="${d}" placeholder="0" aria-label="Piezas de ${etiqueta(d)}">
        </div></div>`).join('')}
      </div>
      <p class="form-text mb-0">Escribe cuántas piezas tienes de cada uno; el total se suma solo.</p>
    </div>`;
  const total = cont.querySelector('.contador-total');
  const piezas = [...cont.querySelectorAll('[data-den]')];
  cont.querySelector('.contador-toggle').addEventListener('click', () => {
    cont.querySelector('.contador-denoms').classList.toggle('d-none');
    piezas[0].focus();
  });
  piezas.forEach((i) => i.addEventListener('input', () => {
    const suma = piezas.reduce((s, x) => s + Number(x.dataset.den) * (parseInt(x.value, 10) || 0), 0);
    total.value = Math.round(suma * 100) / 100;
    alCambiar?.();
  }));
  // si escribe el total a mano, el desglose ya no aplica
  total.addEventListener('input', () => { piezas.forEach((x) => { x.value = ''; }); alCambiar?.(); });
  return {
    input: total,
    total: () => (total.value === '' ? null : Number(total.value)),
    desglose: () => {
      const d = {};
      piezas.forEach((x) => { const n = parseInt(x.value, 10); if (n > 0) d[x.dataset.den] = n; });
      return Object.keys(d).length ? d : undefined;
    },
    poner: (v) => { piezas.forEach((x) => { x.value = ''; }); total.value = v ?? ''; alCambiar?.(); },
  };
}

// Modal de apertura de caja: se usa al entrar a la captura y desde "Mi caja"
function abrirCaja({ obligatorio = false } = {}) {
  return new Promise((resolve) => {
    let el = document.getElementById('modal-abrir-caja');
    if (el) el.remove();
    el = document.createElement('div');
    el.className = 'modal fade'; el.id = 'modal-abrir-caja'; el.tabIndex = -1;
    el.innerHTML = `<div class="modal-dialog"><form class="modal-content" novalidate>
      <div class="modal-header"><h5 class="modal-title"><i class="bi bi-unlock"></i> Abrir mi caja</h5>
        <button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
      <div class="modal-body">
        <p class="mb-2">Antes de vender, <strong>cuenta el efectivo que hay en tu caja</strong> (el fondo para dar cambio).
          Al cerrar tu turno, el corte se compara contra esta cantidad.</p>
        <div class="alert alert-light border small py-2 mb-3 d-none sugerencia"></div>
        <label class="form-label fw-semibold">¿Con cuánto efectivo empiezas?</label>
        <div class="contador"></div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">${obligatorio ? 'Solo cotizar por ahora' : 'Cancelar'}</button>
        <button class="btn btn-success"><i class="bi bi-unlock"></i> Abrir caja</button>
      </div>
    </form></div>`;
    document.body.appendChild(el);
    const contador = contadorEfectivo(el.querySelector('.contador'), { nombre: 'fondo_inicial' });
    const modal = new bootstrap.Modal(el, { backdrop: obligatorio ? 'static' : true });
    let abierta = null;
    estadoCaja().then((c) => {
      if (c.abierta) return;
      const s = el.querySelector('.sugerencia');
      s.innerHTML = `<i class="bi bi-lightbulb"></i> El fondo de caja habitual es <strong>${dinero(c.fondo_sugerido)}</strong>
        <button type="button" class="btn btn-sm btn-outline-primary ms-2 py-0">Usar ${dinero(c.fondo_sugerido)}</button>
        ${c.ultimo_corte ? `<br>Tu último corte (${fecha(c.ultimo_corte.hasta)}) cerró con ${dinero(c.ultimo_corte.efectivo_contado)} contados.` : ''}`;
      s.classList.remove('d-none');
      s.querySelector('button').addEventListener('click', () => contador.poner(c.fondo_sugerido));
    }).catch(() => {});
    el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (contador.total() === null) { contador.input.focus(); return avisar('Escribe con cuánto efectivo empiezas (puede ser 0)', 'warning'); }
      try {
        const r = await API.post('/caja/abrir', { fondo_inicial: contador.total(), desglose: contador.desglose() });
        avisar(r.mensaje);
        abierta = r.caja;
        modal.hide();
      } catch (err) { avisarError(err); }
    });
    el.addEventListener('shown.bs.modal', () => contador.input.focus());
    el.addEventListener('hidden.bs.modal', async () => {
      el.remove();
      if (abierta) await refrescarCaja().catch(() => {});
      resolve(abierta);
    });
    modal.show();
  });
}

// Cada empleado puede cambiar su propia contraseña desde el menú de su nombre
function abrirCambioPassword() {
  let el = document.getElementById('modal-password');
  if (!el) {
    el = document.createElement('div');
    el.className = 'modal fade'; el.id = 'modal-password'; el.tabIndex = -1;
    el.innerHTML = `<div class="modal-dialog"><form class="modal-content">
      <div class="modal-header"><h5 class="modal-title">Cambiar mi contraseña</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
      <div class="modal-body">
        <div class="mb-2"><label class="form-label">Contraseña actual</label><input name="actual" type="password" class="form-control" required autocomplete="current-password"></div>
        <div class="mb-2"><label class="form-label">Nueva contraseña</label><input name="nueva" type="password" class="form-control" required minlength="8" autocomplete="new-password"></div>
        <div class="mb-2"><label class="form-label">Repite la nueva contraseña</label><input name="repetir" type="password" class="form-control" required minlength="8" autocomplete="new-password"></div>
        <p class="form-text mb-0">Mínimo 8 caracteres.</p>
      </div>
      <div class="modal-footer"><button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button><button class="btn btn-primary">Guardar</button></div>
    </form></div>`;
    document.body.appendChild(el);
    el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.nueva.value !== f.repetir.value) return avisar('Las contraseñas nuevas no coinciden', 'warning');
      try {
        avisar((await API.post('/auth/password', { actual: f.actual.value, nueva: f.nueva.value })).mensaje);
        f.reset();
        bootstrap.Modal.getInstance(el).hide();
      } catch (err) { avisarError(err); }
    });
  }
  bootstrap.Modal.getOrCreateInstance(el).show();
}

// Soporte técnico atiende a todas las papelerías: elige con cuál trabajar
async function prepararCambioPapeleria(u) {
  const sel = document.getElementById('cambiar-papeleria');
  try {
    const lista = (await API.get('/papelerias')).filter((p) => p.activo);
    sel.innerHTML = lista.map((p) => `<option value="${p.id_papeleria}" ${p.id_papeleria === u.id_papeleria ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('');
    sel.addEventListener('change', async () => {
      API.guardarSesion(await API.post('/auth/papeleria', { id_papeleria: Number(sel.value) }));
      location.reload();
    });
  } catch (err) { avisarError(err); }
}

// ---------- Formato ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dinero = (n) => Number(n || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const fecha = (f) => (f ? new Date(f.replace(' ', 'T')).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }) : '');
const fechaCorta = (f) => (f ? new Date(f.slice(0, 10) + 'T12:00').toLocaleDateString('es-MX') : '');

const ESTADOS = {
  vigente: ['Vigente', 'primary'], convertida: ['Convertida en venta', 'success'],
  cancelada: ['Cancelada', 'danger'], pagada: ['Pagada', 'success'], pendiente_entrega: ['Pendiente de entrega', 'warning'],
  entregada: ['Entregada', 'success'],
};
const badgeEstado = (e) => `<span class="badge text-bg-${(ESTADOS[e] || [e, 'secondary'])[1]}">${(ESTADOS[e] || [e])[0]}</span>`;

// ---------- Avisos ----------
function avisar(mensaje, tipo = 'success') {
  let cont = document.getElementById('avisos');
  if (!cont) {
    cont = document.createElement('div');
    cont.id = 'avisos';
    cont.className = 'toast-container position-fixed top-0 end-0 p-3 no-print';
    document.body.appendChild(cont);
  }
  const el = document.createElement('div');
  el.className = `toast align-items-center text-bg-${tipo} border-0`;
  el.innerHTML = `<div class="d-flex"><div class="toast-body">${esc(mensaje)}</div>
    <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button></div>`;
  cont.appendChild(el);
  new bootstrap.Toast(el, { delay: tipo === 'danger' ? 6000 : 3000 }).show();
  el.addEventListener('hidden.bs.toast', () => el.remove());
}
const avisarError = (err) => avisar(err.message || String(err), 'danger');

// "tarjeta:debito" -> { metodo_pago: 'tarjeta', tipo_tarjeta: 'debito' }. Para la factura, el SAT distingue
// tarjeta de crédito (forma de pago 04) y de débito (28).
function formaDePago(valor) {
  const [metodo_pago, tipo_tarjeta] = String(valor).split(':');
  return tipo_tarjeta ? { metodo_pago, tipo_tarjeta } : { metodo_pago };
}
const textoPago = (v) => v.metodo_pago === 'tarjeta'
  ? `Tarjeta${v.tipo_tarjeta ? ` de ${v.tipo_tarjeta === 'credito' ? 'crédito' : 'débito'}` : ''}`
  : { efectivo: 'Efectivo', transferencia: 'Transferencia' }[v.metodo_pago] || v.metodo_pago;

// ---------- Catálogo genérico (tabla + formulario en modal) ----------
// Se usa en clientes, productos, proveedores, usuarios y clasificaciones.
//   columnas: [{ campo, titulo, formato(valor, fila), clase }]
//   campos:   [{ campo, etiqueta, tipo, opciones:[[valor,texto]], sugerencias:[[valor,texto]], requerido, soloAdmin, soloAlCrear, ayuda, col }]
//             { seccion: 'Título', ayuda } dibuja un subtítulo dentro del formulario
//   acciones: [{ texto, icono, titulo, alClic(fila) }] botones extra por renglón (kárdex, historial...)
//   estado:   true -> lo que aparece en reportes no se borra: el administrador lo deshabilita / habilita
//             (PUT endpoint/:id/estado) y puede filtrar activos, deshabilitados o todos
function Catalogo(cfg) {
  const cont = document.querySelector(cfg.contenedor);
  const idModal = `modal-${cfg.endpoint.replace(/\W/g, '')}`;
  let filas = [];
  let editando = null;

  cont.innerHTML = `
    <div class="d-flex flex-wrap gap-2 mb-3">
      ${cfg.buscar !== false ? `<div class="input-group" style="max-width:340px"><span class="input-group-text bg-white"><i class="bi bi-search"></i></span>
        <input class="form-control buscar border-start-0" placeholder="${cfg.placeholder || 'Buscar...'}"></div>` : ''}
      ${cfg.estado && ES_ADMIN() ? `<select class="form-select filtro-estado" style="max-width:190px" title="Mostrar">
        <option value="activos">Activos</option><option value="deshabilitados">Deshabilitados</option><option value="todos">Todos</option></select>` : ''}
      ${cfg.puedeCrear !== false ? `<button class="btn btn-primary ms-auto nuevo"><i class="bi bi-plus-lg"></i> ${cfg.textoNuevo || 'Nuevo'}</button>` : ''}
    </div>
    <div class="card"><div class="table-responsive">
      <table class="table table-hover mb-0">
        <thead class="table-light"><tr>${cfg.columnas.map((c) => `<th class="${c.clase || ''}">${c.titulo}</th>`).join('')}<th></th></tr></thead>
        <tbody></tbody>
      </table>
    </div></div>
    <div class="modal fade" id="${idModal}" tabindex="-1"><div class="modal-dialog modal-lg"><form class="modal-content" novalidate>
      <div class="modal-header"><h5 class="modal-title"></h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
      <div class="modal-body"><div class="row g-3 campos"></div></div>
      <div class="modal-footer"><button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
        <button class="btn btn-primary">Guardar</button></div>
    </form></div></div>`;

  const tbody = cont.querySelector('tbody');
  const modalEl = cont.querySelector('.modal');
  const modal = new bootstrap.Modal(modalEl);
  const form = modalEl.querySelector('form');

  let imagenNueva; // undefined: sin cambio · data URL: foto nueva · null: quitar la foto
  function campoHTML(f, valor) {
    if (f.tipo === 'imagen') {
      return `<div class="col-12"><div class="d-flex align-items-center gap-3 campo-imagen">
        <div class="vista-imagen">${editando ? fotoProducto(editando, 'grande') : '<span class="foto-prod sin-foto grande" style="--c:#adb5bd"><i class="bi bi-image"></i></span>'}</div>
        <div>
          <label class="btn btn-outline-primary btn-sm mb-1"><i class="bi bi-camera"></i> Elegir o tomar foto
            <input type="file" accept="image/*" hidden data-imagen></label>
          <button type="button" class="btn btn-sm btn-link text-danger mb-1 ${editando?.imagen_v ? '' : 'd-none'}" data-quitar-imagen>Quitar foto</button>
          <div class="form-text mt-0">${f.ayuda || ''}</div>
        </div></div></div>`;
    }
    if (f.seccion) {
      return `<div class="col-12 mt-3"><h6 class="border-bottom pb-1 mb-1">${f.seccion}</h6>${f.ayuda ? `<div class="form-text mt-0">${f.ayuda}</div>` : ''}</div>`;
    }
    const deshabilitado = (f.soloAdmin && !ES_ADMIN()) || (f.soloAlCrear && editando) ? 'disabled' : '';
    const req = f.requerido ? 'required' : '';
    const v = esc(valor ?? f.porDefecto ?? '');
    let input;
    if (f.tipo === 'select') {
      const ops = (typeof f.opciones === 'function' ? f.opciones() : f.opciones)
        .map(([val, txt]) => `<option value="${esc(val)}" ${String(val) === String(valor ?? f.porDefecto ?? '') ? 'selected' : ''}>${esc(txt)}</option>`).join('');
      input = `<select class="form-select" name="${f.campo}" ${req} ${deshabilitado}>${f.requerido ? '' : '<option value="">—</option>'}${ops}</select>`;
    } else {
      const lista = f.sugerencias ? `lista-${f.campo}` : '';
      input = `<input class="form-control ${f.mayusculas ? 'text-uppercase' : ''}" name="${f.campo}" type="${f.tipo || 'text'}" value="${v}" ${f.paso ? `step="${f.paso}"` : ''} ${req} ${deshabilitado}
        ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.maximo ? `maxlength="${f.maximo}"` : ''} ${f.patron ? `pattern="${f.patron}"` : ''} ${lista ? `list="${lista}"` : ''}>`
        + (lista ? `<datalist id="${lista}">${f.sugerencias.map(([val, txt]) => `<option value="${esc(val)}">${esc(txt)}</option>`).join('')}</datalist>` : '');
    }
    const ayuda = (f.soloAlCrear && editando) ? '' : (f.ayuda || (f.soloAdmin && !ES_ADMIN() ? 'Solo el administrador puede cambiar este dato' : ''));
    return `<div class="col-md-${f.col || 6}"><label class="form-label">${f.etiqueta}${f.requerido ? ' *' : ''}</label>${input}
      ${ayuda ? `<div class="form-text">${ayuda}</div>` : ''}</div>`;
  }

  function abrir(fila = null) {
    editando = fila;
    imagenNueva = undefined;
    modalEl.querySelector('.modal-title').textContent = fila ? `Editar ${cfg.nombre}` : `Nuevo ${cfg.nombre}`;
    const campos = cfg.campos.filter((f) => !(f.soloEditar && !fila) && !(f.ocultarAlEditar && fila));
    modalEl.querySelector('.campos').innerHTML = campos.map((f) => campoHTML(f, fila ? fila[f.campo] : undefined)).join('');
    cfg.alAbrir?.(form, fila);
    form.querySelector('[data-imagen]')?.addEventListener('change', async (e) => {
      const archivo = e.target.files[0];
      if (!archivo) return;
      try {
        imagenNueva = await reducirImagen(archivo);
        form.querySelector('.vista-imagen').innerHTML = `<img class="foto-prod grande" src="${imagenNueva}" alt="">`;
        form.querySelector('[data-quitar-imagen]').classList.remove('d-none');
      } catch (err) { avisarError(err); }
    });
    form.querySelector('[data-quitar-imagen]')?.addEventListener('click', (e) => {
      imagenNueva = editando?.imagen_v ? null : undefined;
      form.querySelector('.vista-imagen').innerHTML = fotoProducto({ ...(editando || {}), imagen_v: null, nombre: form.nombre?.value }, 'grande');
      e.target.classList.add('d-none');
    });
    modal.show();
    setTimeout(() => form.querySelector('input:not([disabled]),select:not([disabled])')?.focus(), 300);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) { form.classList.add('was-validated'); return; }
    const body = editando ? { ...editando } : {};
    new FormData(form).forEach((v, k) => { body[k] = v; });
    try {
      const datos = cfg.transformar ? cfg.transformar(body, editando) : body;
      const r = editando
        ? await API.put(`${cfg.endpoint}/${editando[cfg.id]}`, datos)
        : await API.post(cfg.endpoint, datos);
      // La foto se guarda aparte, ya con el id del producto
      const idGuardado = editando ? editando[cfg.id] : r.id;
      if (imagenNueva) await API.put(`${cfg.endpoint}/${idGuardado}/imagen`, { imagen: imagenNueva });
      if (imagenNueva === null) await API.del(`${cfg.endpoint}/${idGuardado}/imagen`);
      modal.hide();
      form.classList.remove('was-validated');
      avisar(r.mensaje || 'Guardado');
      cargar();
      cfg.alGuardar?.(r);
    } catch (err) { avisarError(err); }
  });

  async function cargar() {
    try {
      const q = cont.querySelector('.buscar')?.value.trim();
      const params = new URLSearchParams();
      if (q) params.set('buscar', q);
      const est = cont.querySelector('.filtro-estado')?.value;
      if (est && est !== 'activos') params.set('estado', est);
      filas = await API.get(cfg.endpoint + (params.size ? `?${params}` : ''));
      const puedeCambiarEstado = (f) => cfg.estado && ES_ADMIN() && (cfg.puedeDeshabilitar ? cfg.puedeDeshabilitar(f) : true);
      tbody.innerHTML = filas.length ? filas.map((f, i) => {
        const inactivo = cfg.estado && Number(f.activo) === 0;
        return `<tr class="${inactivo ? 'fila-inactiva' : ''}">
        ${cfg.columnas.map((c, j) => `<td class="${c.clase || ''}">${c.formato ? c.formato(f[c.campo], f) : esc(f[c.campo])}${(c.campo === 'nombre' || (j === 1 && !cfg.columnas.some((x) => x.campo === 'nombre'))) && inactivo ? ' <span class="badge text-bg-secondary">Deshabilitado</span>' : ''}</td>`).join('')}
        <td class="text-end text-nowrap acciones">
          ${(cfg.acciones || []).map((a, k) => `<button class="btn btn-sm btn-outline-secondary" data-accion="${k}" data-i="${i}" title="${a.titulo || a.texto}"><i class="bi bi-${a.icono}"></i> ${a.texto}</button>`).join('')}
          ${!inactivo && (cfg.puedeEditar ? cfg.puedeEditar(f) : true) ? `<button class="btn btn-sm btn-outline-primary" data-editar="${i}" title="Editar"><i class="bi bi-pencil"></i></button>` : ''}
          ${puedeCambiarEstado(f) ? (inactivo
            ? `<button class="btn btn-sm btn-outline-success" data-estado="${i}" title="Volver a habilitar"><i class="bi bi-arrow-counterclockwise"></i> Habilitar</button>`
            : `<button class="btn btn-sm btn-outline-secondary" data-estado="${i}" title="Deshabilitar: ya no aparece para vender, pero se conserva en los reportes"><i class="bi bi-slash-circle"></i></button>`) : ''}
          ${(cfg.puedeEliminar ? cfg.puedeEliminar(f) : false) ? `<button class="btn btn-sm btn-outline-danger" data-eliminar="${i}" title="Eliminar (no se ha usado)"><i class="bi bi-trash"></i></button>` : ''}
        </td></tr>`;
      }).join('')
        : `<tr><td colspan="${cfg.columnas.length + 1}" class="text-center text-muted py-4">Sin registros</td></tr>`;
    } catch (err) { avisarError(err); }
  }

  tbody.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-editar]');
    const el = e.target.closest('[data-eliminar]');
    const ac = e.target.closest('[data-accion]');
    const st = e.target.closest('[data-estado]');
    if (ed) abrir(filas[ed.dataset.editar]);
    if (ac) cfg.acciones[ac.dataset.accion].alClic(filas[ac.dataset.i]);
    if (st) {
      const fila = filas[st.dataset.estado];
      const activar = Number(fila.activo) === 0;
      if (!activar && !confirm(`¿Deshabilitar "${fila.nombre}"?\n\nYa no aparecerá para vender ni cotizar, pero sus movimientos se conservan en los reportes. Lo puedes volver a habilitar cuando quieras.`)) return;
      try { avisar((await API.put(`${cfg.endpoint}/${fila[cfg.id]}/estado`, { activo: activar })).mensaje); cargar(); } catch (err) { avisarError(err); }
    }
    if (el) {
      const fila = filas[el.dataset.eliminar];
      if (!confirm(`¿Eliminar "${fila.nombre}"? No se ha usado en ningún movimiento.`)) return;
      try { avisar((await API.del(`${cfg.endpoint}/${fila[cfg.id]}`)).mensaje); cargar(); } catch (err) { avisarError(err); }
    }
  });
  cont.querySelector('.nuevo')?.addEventListener('click', () => abrir());
  cont.querySelector('.filtro-estado')?.addEventListener('change', cargar);
  let t;
  cont.querySelector('.buscar')?.addEventListener('input', () => { clearTimeout(t); t = setTimeout(cargar, 250); });

  cargar();
  return { cargar, abrir };
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.getElementById('resultados-busqueda')?.classList.add('d-none');
});

// ---------- Historial (como el kárdex, pero de un cliente o de un proveedor) ----------
function modalHistorial() {
  let el = document.getElementById('modal-historial');
  if (!el) {
    el = document.createElement('div');
    el.className = 'modal fade';
    el.id = 'modal-historial';
    el.tabIndex = -1;
    el.innerHTML = `<div class="modal-dialog modal-xl modal-dialog-scrollable"><div class="modal-content">
      <div class="modal-header"><h5 class="modal-title"></h5><button class="btn-close" data-bs-dismiss="modal"></button></div>
      <div class="modal-body"></div></div></div>`;
    document.body.appendChild(el);
  }
  return { el, modal: bootstrap.Modal.getOrCreateInstance(el) };
}
const dato = (titulo, valor, nota = '') => `<div class="col-6 col-md"><div class="dato-resumen"><div class="small text-muted">${titulo}</div>
  <div class="fs-5 fw-semibold">${valor}</div>${nota ? `<div class="small text-muted">${nota}</div>` : ''}</div></div>`;

async function verHistorialCliente(id) {
  const h = await API.get(`/clientes/${id}/historial`);
  const { el, modal } = modalHistorial();
  const r = h.resumen;
  el.querySelector('.modal-title').innerHTML = `<i class="bi bi-clock-history"></i> Compras de ${esc(h.cliente.nombre)} <small class="text-muted">${esc(h.cliente.codigo)}</small>`;
  const factura = (v) => v.factura === 'timbrada' ? '<span class="badge text-bg-success">Facturada</span>'
    : v.factura === 'cancelada' ? '<span class="badge text-bg-secondary">CFDI cancelado</span>'
    : v.factura ? '<span class="badge text-bg-warning">Factura pendiente</span>' : '';
  el.querySelector('.modal-body').innerHTML = `
    <div class="row g-2 mb-3">
      ${dato('Compras', r.compras, r.primera ? `desde ${fechaCorta(r.primera)}` : 'sin compras')}
      ${dato('Total comprado', dinero(r.total))}
      ${dato('Ticket promedio', dinero(r.promedio))}
      ${dato('Ahorró con su descuento', dinero(r.ahorro), `descuento actual ${Number(h.cliente.porcentaje_descuento)}%`)}
      ${dato('Última compra', r.ultima ? fechaCorta(r.ultima) : '—')}
    </div>
    <div class="row g-3">
      <div class="col-lg-8">
        <h6>Ventas</h6>
        <div class="table-responsive"><table class="table table-sm table-hover align-middle">
          <thead class="table-light"><tr><th>Folio</th><th>Fecha</th><th>Pago</th><th class="text-end">Productos</th><th class="money">Total</th><th>Estado</th><th></th></tr></thead>
          <tbody>${h.ventas.map((v) => `<tr class="${v.estado === 'cancelada' ? 'fila-inactiva' : ''}">
            <td class="fw-semibold">${v.folio}</td><td>${fecha(v.fecha)}</td><td>${textoPago(v)}</td><td class="text-end">${v.productos}</td>
            <td class="money">${dinero(v.total)}</td><td>${badgeEstado(v.estado)} ${factura(v)}</td>
            <td class="text-end"><a class="btn btn-sm btn-outline-secondary" href="/nota.html?tipo=venta&id=${v.id_venta}" target="_blank" title="Ver nota"><i class="bi bi-eye"></i></a></td></tr>`).join('')
            || '<tr><td colspan="7" class="text-center text-muted py-3">Todavía no ha comprado</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="col-lg-4">
        <h6>Lo que más se lleva</h6>
        <ul class="list-group mb-3">${h.productos.map((p) => `<li class="list-group-item d-flex justify-content-between"><span>${esc(p.nombre)}</span>
          <span class="text-muted text-nowrap">${p.piezas} pzas</span></li>`).join('') || '<li class="list-group-item text-muted">—</li>'}</ul>
        <h6>Cotizaciones</h6>
        <ul class="list-group">${h.cotizaciones.map((c) => `<a class="list-group-item list-group-item-action d-flex justify-content-between align-items-center"
            href="/nota.html?tipo=cotizacion&id=${c.id_cotizacion}" target="_blank"><span>#${c.folio} · ${fechaCorta(c.fecha)}<br>${badgeEstado(c.estado)}</span>
            <span class="money">${dinero(c.total)}</span></a>`).join('') || '<li class="list-group-item text-muted">Sin cotizaciones</li>'}</ul>
      </div>
    </div>`;
  modal.show();
}

async function verComprasProveedor(id) {
  const h = await API.get(`/proveedores/${id}/compras`);
  const { el, modal } = modalHistorial();
  const r = h.resumen;
  el.querySelector('.modal-title').innerHTML = `<i class="bi bi-clock-history"></i> Compras a ${esc(h.proveedor.nombre)}`;
  el.querySelector('.modal-body').innerHTML = `
    <div class="row g-2 mb-3">
      ${dato('Compras', r.compras)}${dato('Total comprado', dinero(r.total))}${dato('Última compra', r.ultima ? fechaCorta(r.ultima) : '—')}
    </div>
    <table class="table table-sm table-hover"><thead class="table-light"><tr><th>Folio</th><th>Fecha</th><th>Folio del proveedor</th>
      <th class="text-end">Productos</th><th class="money">Total</th><th>Registró</th></tr></thead>
      <tbody>${h.compras.map((c) => `<tr><td class="fw-semibold">${c.folio}</td><td>${fecha(c.fecha)}</td><td>${esc(c.folio_proveedor || '—')}</td>
        <td class="text-end">${c.productos}</td><td class="money">${dinero(c.total)}</td><td>${esc(c.usuario)}</td></tr>`).join('')
        || '<tr><td colspan="6" class="text-center text-muted py-3">Todavía no se le ha comprado</td></tr>'}</tbody></table>`;
  modal.show();
}

// ---------- Fotos de productos ----------
// Si el producto no tiene foto se muestra un ícono según lo que es (cuaderno, pluma, USB...) con el color
// de su clasificación, para que el catálogo se pueda recorrer con la vista aunque falten fotos.
const ICONOS_PRODUCTO = [
  [/cartucho/i, 'printer'], [/calculadora/i, 'calculator'], [/cuaderno|libreta|block|recibos/i, 'journal-text'],
  [/marcatextos/i, 'highlighter'], [/bol[ií]grafo|plum[oó]n|marcador|corrector/i, 'pen'],
  [/l[aá]piz|l[aá]pices|colores de madera|crayones|carboncillo|gises/i, 'pencil'],
  [/goma|borrador/i, 'eraser'], [/tijeras|c[uú]ter/i, 'scissors'], [/regla|geometr[ií]a|comp[aá]s|tabla de corte/i, 'rulers'],
  [/clips|grapas|broches|engrapadora|desengrapadora|perforadora/i, 'paperclip'], [/sobre/i, 'envelope'],
  [/folder|carpeta|caja de archivo|separadores|protectores/i, 'folder2'], [/notas adhesivas|etiquetas/i, 'sticky'],
  [/pincel/i, 'brush'], [/acuarela|pintura|plastilina/i, 'palette'], [/bastidor/i, 'easel'],
  [/pegamento|sil[ií]c[oó]n|tinta|diamantina/i, 'droplet'], [/hojas|papel|cartulina|foami|opalina|forro/i, 'file-earmark'],
  [/mapa/i, 'map'], [/lapicera/i, 'backpack'], [/memoria|hub/i, 'usb-drive'], [/microsd/i, 'sd-card'], [/mouse/i, 'mouse'],
  [/teclado/i, 'keyboard'], [/cable|cargador|adaptador/i, 'plug'], [/aud[ií]fonos/i, 'headphones'], [/pilas/i, 'battery-full'],
  [/funda|laptop|pantallas/i, 'laptop'], [/bocinas/i, 'speaker'], [/dvd|disco/i, 'disc'], [/l[aá]mpara/i, 'lamp'],
  [/celular/i, 'phone'], [/cinta/i, 'tag'],
];
const COLORES_CLASIF = ['#2f6fb0', '#7254b8', '#c2560c', '#0f766e', '#b42363', '#4d7c0f', '#a16207', '#475569'];
const COLOR_FIJO = { Escolar: '#2f6fb0', Oficina: '#7254b8', Arte: '#c2410c', 'Accesorios de cómputo': '#0f766e' };
function colorClasificacion(nombre = '') {
  if (COLOR_FIJO[nombre]) return COLOR_FIJO[nombre];
  let h = 0;
  for (const c of nombre) h = (h * 31 + c.charCodeAt(0)) % 997;
  return COLORES_CLASIF[h % COLORES_CLASIF.length];
}
function fotoProducto(p, tam = '') {
  if (p.imagen_v) return `<img class="foto-prod ${tam}" src="/api/imagenes/producto/${p.id_producto}?v=${p.imagen_v}" alt="" loading="lazy">`;
  const icono = (ICONOS_PRODUCTO.find(([re]) => re.test(p.nombre || '')) || [null, 'box-seam'])[1];
  return `<span class="foto-prod sin-foto ${tam}" style="--c:${colorClasificacion(p.clasificacion)}"><i class="bi bi-${icono}"></i></span>`;
}

// Reduce la foto en el navegador antes de subirla (máx. 400 px, WebP): una foto de celular de 3 MB queda en ~30 KB
async function reducirImagen(archivo, max = 400) {
  if (!archivo.type.startsWith('image/')) throw new Error('El archivo no es una imagen');
  const img = await createImageBitmap(archivo);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const webp = c.toDataURL('image/webp', 0.82);
  return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', 0.85);
}
