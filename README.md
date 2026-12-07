# CRCASA · Sistema de ventas e inventario para papelería

Sistema web de punto de venta y control de inventario para papelerías de artículos escolares y de oficina. **Varias papelerías usan el mismo sistema**, cada una con sus propios productos, clientes, proveedores, ventas, reglas y empleados; ninguna ve los datos de las demás. Lo usan los **empleados** de la papelería (principalmente el capturista en mostrador) para registrar ventas, elaborar cotizaciones, administrar clientes y registrar compras a proveedores. **Los clientes no entran al sistema.**

**Materia:** Programación Web (AEB-1055) · TecNM Campus Tijuana · Ago–Dic 2026
**Equipo CRCASA:** Carretero Ocaña Kevin Isaac · Cruz Cárdenas Luis Ángel · Sánchez Sánchez Ximena Montserrat
**Profesor:** Rogelio Escobedo Mitre

## Conceptos (corregidos en la revisión)

| Término | Significado | Efecto en inventario |
|---|---|---|
| **Papelería** | Cada negocio que usa el sistema (los datos de prueba traen 3) | — |
| **Usuario** | Empleado de una papelería que usa el sistema (capturista, administrador, soporte) | — |
| **Cliente** | A quien le vendemos. Está en el catálogo de clientes, no inicia sesión | — |
| **Proveedor** | A quien le compramos mercancía | — |
| **Venta** | Operación con un cliente | **Resta** existencia |
| **Compra** | Operación con un proveedor | **Suma** existencia |
| **Cotización** | Propuesta de precio para un cliente | **No afecta** |
| **Nota de venta** | Comprobante que imprime el sistema al registrar una venta (no es factura) | — |
| **Solicitud de factura** | Datos fiscales del cliente tal como vienen en su Constancia de Situación Fiscal (RFC, nombre, régimen, C.P. fiscal, uso de CFDI). Con ellos se timbra un CFDI 4.0 **de prueba** en el sandbox del PAC Facturama (sin validez fiscal) | — |
| **Factura global** | CFDI a "PUBLICO EN GENERAL" (RFC XAXX010101000) que junta las ventas que no se facturaron a un cliente, por día, semana, quincena o mes | — |

## Roles

| Rol | Quién es | Qué puede hacer |
|---|---|---|
| Capturista | Empleado de mostrador | Captura de ventas y cotizaciones, alta de clientes, consulta de productos, marcar pedidos entregados, registrar solicitudes de factura (también de tickets de mostrador) |
| Administrador | Dueño o encargado de la papelería | Todo lo anterior + productos, clasificaciones, proveedores, compras, asignar % de descuento a clientes, cancelar ventas, facturación (cancelar CFDI con motivo y factura global), panel de resumen |
| Soporte técnico | Equipo de desarrollo | Todo + papelerías y usuarios. Atiende a todas las papelerías y elige con cuál trabajar desde el menú. Es el único que da de alta papelerías y empleados |

## Reglas de negocio

- **Descuento asignado por cliente:** cada cliente tiene un porcentaje fijo que asigna el administrador en el catálogo de clientes. Al teclear el código del cliente en la captura aparece su descuento y se aplica al total. **Los descuentos no se acumulan.**
- **El descuento no se edita al capturar:** se aplica siempre el que el administrador asignó al cliente; ni el capturista ni el administrador lo cambian en la operación.
- **Cotizaciones:** tienen vigencia (15 días por defecto). Mientras estén vigentes se pueden editar: quitar, agregar o cambiar cantidades, y todo se recalcula. Los productos que ya estaban conservan el precio cotizado. No apartan mercancía.
- **Convertir cotización en venta:** se valida la existencia; si falta algún producto, el sistema lista qué falta y el capturista decide si ajusta la cantidad o lo quita. Solo al convertirla se descuenta el inventario.
- **Pedido para recoger:** se registra como venta con estado *pendiente de entrega* y se marca como *entregada* cuando el cliente pasa por él.
- **Cancelar una venta** (solo administrador) regresa la mercancía a la existencia. Si la venta tiene factura vigente, primero se cancela la factura con el motivo 03; si está en una factura global, primero se cancela la global.
- **Facturación (CFDI 4.0):** el RFC de 12 caracteres es de empresa y el de 13 de persona; el régimen tiene que ser de ese tipo de persona y el uso de CFDI tiene que estar permitido para el régimen (por ejemplo, 605 y 616 solo admiten S01). El nombre va como en la constancia, sin "S.A. de C.V.". Cada producto lleva su clave del SAT (01010101 si no se clasificó). La tarjeta de crédito es forma de pago 04 y la de débito 28. El descuento del cliente se desglosa en cada concepto.
- **Cancelar una factura** requiere motivo: 02 (se emitió con errores; después se vuelve a facturar) o 03 (no se llevó a cabo la operación). La factura global se cancela con 02 o con 04 (un cliente pidió factura de una venta que estaba en la global).
- **Factura global:** las ventas sin factura propia se reportan en un CFDI a PUBLICO EN GENERAL, un concepto por ticket (clave 01010101, unidad ACT, descripción "Venta" y el folio). Se timbra al cierre del periodo y a más tardar 24 horas después.
- La existencia de un producto solo cambia por ventas, compras y cancelaciones; no se edita a mano.
- **Folios por papelería:** ventas, cotizaciones, compras y cortes llevan un folio consecutivo propio de cada papelería (empiezan en 1).
- **Cobro con cambio:** en ventas en efectivo el capturista anota con cuánto pagó el cliente; el sistema calcula el cambio y lo imprime en la nota. Si el pago no alcanza, no deja registrar la venta.
- **Kárdex:** cada entrada y salida de mercancía (existencia inicial, venta, compra, cancelación) queda registrada con la existencia resultante, el folio y el empleado.
- **Apertura de caja:** antes de vender, cada empleado abre su caja contando el efectivo con el que empieza (puede contarlo por billetes y monedas). **Sin caja abierta no se pueden registrar ventas** (las cotizaciones sí). Cada empleado tiene a lo más una caja abierta; el administrador fija el fondo habitual que se sugiere.
- **Entradas y salidas de efectivo:** lo que entra o sale de la caja sin ser venta (pago de garrafón, retiro del encargado, reposición de fondo) se anota con su motivo. No se puede sacar más efectivo del que debería haber.
- **Corte de caja:** cierra la caja. El empleado cuenta el efectivo y el sistema lo compara con *fondo de apertura + ventas en efectivo + entradas − salidas*; registra la diferencia, el conteo por billetes y el comprobante imprimible. El fondo sale de la apertura y no se puede cambiar al cerrar. El administrador ve qué cajas están abiertas y cuánto debería haber en cada una.
- **Reportes:** ventas por rango de fechas agrupadas por día, empleado, forma de pago, clasificación o producto, e inventario con su valor; se descargan como archivo Excel (.xlsx) o PDF generado por el servidor. La bitácora también se exporta.
- **Sugerencia de compra:** productos en o debajo del mínimo, agrupados por proveedor, con la cantidad para llegar al doble del mínimo; se cargan a la compra con un clic.
- **Seguridad:** tras 5 intentos fallidos el usuario se bloquea 15 minutos (20 por IP); cada empleado puede cambiar su contraseña.
- **Bitácora:** cancelaciones, cambios de precio y descuento, compras, cortes y cambios de usuarios quedan registrados con quién y cuándo.

## Tecnologías

| Capa | Tecnología |
|---|---|
| Frontend | HTML5, CSS3, JavaScript, Bootstrap 5 (servido local desde npm) |
| Backend | Node.js + Express |
| Base de datos | MySQL / MariaDB |
| Autenticación | JWT + contraseñas con bcrypt |

## Estructura

```
database/        schema.sql (13 tablas) y seed.sql (datos de prueba)
scripts/         crear-usuario.js
src/
  app.js         servidor Express
  config/        conexión a MySQL y helper de transacciones
  middleware/    verificación de token y roles
  services/      cálculo de partidas, descuentos y existencia
  controllers/   lógica de cada módulo
  routes/        endpoints de la API
public/          pantallas (HTML + JS)
tests/           prueba de punta a punta de los flujos principales
```

## Cómo correrlo

```bash
git clone https://github.com/xsep423/CRCASA.git
cd CRCASA
npm install
cp .env.example .env          # pon tu usuario/contraseña de MySQL
mysql -u root -p < database/schema.sql
mysql -u root -p < database/seed.sql
npm run crear-usuario -- soporte Soporte2026 soporte "Soporte CRCASA"
# capturista y administrador llevan al final la papelería (1, 2 o 3)
npm run crear-usuario -- admin1 Admin2026x administrador "Dueño El Estudiante" 1
npm run crear-usuario -- caja1 Caja2026xx capturista "Capturista El Estudiante" 1
npm run crear-usuario -- admin2 Admin2026x administrador "Dueño La Pluma" 2
npm run crear-usuario -- admin3 Admin2026x administrador "Dueño Arcoíris" 3
npm run dev
```

Abrir http://localhost:3000 · Probar conexión: http://localhost:3000/api/salud · Pruebas: `npm test`

> Ojo: `schema.sql` borra y vuelve a crear la base de datos `papeleria_crcasa`.

## Despliegue en la nube (Vercel + TiDB Cloud)

La app corre en **Vercel** (la API Express como función serverless y las pantallas como archivos estáticos) y la base de datos en **TiDB Cloud Serverless** (gratis y compatible con MySQL).

1. **Base de datos.** En https://tidbcloud.com crea un cluster *Serverless* y en *Connect* copia host, puerto (4000), usuario y contraseña.
2. **Cargar la base.** En tu computadora, pon esos datos en `.env` con `DB_SSL=true` y corre:
   ```bash
   npm run cargar-bd
   npm run crear-usuario -- soporte <contraseña> soporte "Soporte CRCASA"
   npm run crear-usuario -- admin1 <contraseña> administrador "Dueño El Estudiante" 1
   ```
   Después regresa tu `.env` a la base local.
3. **Vercel.** En https://vercel.com → *Add New Project* → importa `xsep423/CRCASA`. Framework: *Other* (el `vercel.json` ya trae el build). En *Environment Variables* agrega:
   `DB_HOST`, `DB_PORT=4000`, `DB_USER`, `DB_PASSWORD`, `DB_NAME=papeleria_crcasa`, `DB_SSL=true`, `DB_TIME_ZONE=America/Tijuana`, `JWT_SECRET` (cadena larga y aleatoria) y `JWT_EXPIRES=8h`.
4. **Deploy.** Al terminar, abre `https://<tu-proyecto>.vercel.app/api/salud`; debe responder `{"ok":true,"bd":"conectada"}`.

Cada push a `main` vuelve a desplegar solo.

## Pantallas

El menú es una barra lateral con tres grupos: **Mostrador** (Vender, Cotizaciones, Ventas, Mi caja), **Catálogos** (Productos, Clientes, Proveedores) y **Administración** (Resumen del día, Compras, Facturación, Reportes, Bitácora). Cada empleado solo ve lo que le corresponde según su rol. En celular el menú se abre con el botón ☰.

| Pantalla | Archivo | Roles |
|---|---|---|
| Inicio de sesión (empleados) | `index.html` | Todos |
| Vender: captura de venta / cotización (carátula) | `venta.html` | Todos |
| Cotizaciones | `cotizaciones.html` | Todos |
| Ventas, pedidos para recoger y solicitudes de factura | `ventas.html` | Todos (cancelar: admin) |
| Papelerías que usan el sistema | `papelerias.html` | Soporte |
| Mi caja: apertura, entradas/salidas y corte | `corte.html` | Todos (el administrador ve las cajas abiertas y los cortes de toda la papelería) |
| Reportes de ventas e inventario | `reportes.html` | Administrador |
| Bitácora | `bitacora.html` | Administrador |
| Clientes, con su historial de compras | `clientes.html` | Todos consultan; alta, descuento y deshabilitar: admin |
| Productos, con su kárdex | `productos.html` | Consulta todos, edición y deshabilitar admin |
| Compras a proveedores | `compras.html` | Admin |
| Proveedores, con lo que se les ha comprado | `proveedores.html` | Admin |
| Resumen del día (indicadores, reglas, clasificaciones) | `panel.html` | Admin |
| Usuarios | `usuarios.html` | Soporte |
| Nota de venta / cotización imprimible | `nota.html` | Todos |

**Pantalla Vender** (pensada como los puntos de venta de mostrador): un solo buscador arriba donde se escanea el código de barras o se escribe el código o nombre (aparecen sugerencias; flechas + Enter o clic), el catálogo completo en el botón **Productos (F3)** igual que *Elegir cliente*, la lista de lo que lleva el cliente con botones − / + y, a la derecha, el cliente, el total grande, la forma de pago en un toque y el botón **Cobrar**.

**Atajos:** F1 buscar producto (desde cualquier pantalla lleva a Vender) · F3 todos los productos · F6 elegir cliente · F2 cobrar · F4 guardar como cotización.

**Fotos de productos.** En *Productos → Editar*, el botón *Elegir o tomar foto* abre la cámara en el celular o un archivo en la computadora; la foto se reduce en el navegador (400 px, WebP, ~30 KB) y se guarda en la base (Vercel no tiene disco). Se ven en la ventana *Productos* de Vender (mosaicos), en las sugerencias del buscador, en la venta y en la lista de productos. Si un producto no tiene foto se muestra un ícono de lo que es (cuaderno, pluma, USB...) con el color de su clasificación.

Los 112 productos del catálogo de prueba traen **fotos reales** en `database/fotos/<código>.webp` (de Wikimedia Commons, con licencia libre; autores y licencias en [`database/fotos/CREDITOS.md`](database/fotos/CREDITOS.md)). `npm run cargar-bd` y `npm run simular` las ponen solas; para ponerlas en una base que ya existe sin tocar nada más: `npm run cargar-fotos` (o `-- --env .env.tidb` para la nube). Solo se ponen a productos **sin foto**, así que no borran las que el administrador tomó con el celular; `--reemplazar` las cambia todas.

**Reportes de ventas.** Botones de periodo rápido (hoy, 7 días, este mes, 30 días) y filtros por categoría, empleado, forma de pago y **cliente**. Arriba: ventas, piezas, vendido, **ticket promedio**, descuentos y canceladas, cada uno con una flecha que lo compara contra el periodo anterior del mismo tamaño (un solo día se compara con el mismo día de la semana pasada). Debajo, la gráfica de **ventas por día** (fines de semana en gris) y la de **horas pico**. La tabla se puede ver por categoría y producto, producto, **cliente** (compras, ticket promedio, descuento que se le dio y última compra; al tocarlo se abre su historial), día, **hora del día**, empleado o forma de pago. Todo se descarga en Excel o PDF con los mismos filtros.

**Reportes de inventario.** Tres vistas: **Existencias** (lo que hay y su valor, por categoría), **Sin movimiento** (productos con existencia que no se vendieron en los últimos 7 a 90 días, ordenados por el dinero que tienen parado, con su última venta) y **Por agotarse** (cuántos días alcanza la existencia al ritmo de venta del periodo, la fecha aproximada en que se acaba y cuántas piezas comprar para tener existencia para 30 días, con su costo). También se descargan en Excel o PDF.

**Nada que aparezca en reportes se borra.** Productos, clientes y proveedores se *deshabilitan*: dejan de aparecer para vender, cotizar o comprar, pero sus ventas, compras y kárdex se conservan, y el administrador los puede volver a habilitar (filtro *Activos / Deshabilitados / Todos*). Una clasificación solo se puede eliminar si nunca tuvo productos.

## API

Todo requiere `Authorization: Bearer <token>` excepto el login.

| Método | Ruta | Acceso |
|---|---|---|
| POST | `/api/auth/login` | Público |
| GET | `/api/productos?buscar=&clasificacion=&bajo_minimo=1` · `/api/productos/codigo/:codigo` | Todos |
| POST / PUT | `/api/productos/:id` · `PUT /api/productos/:id/estado` (habilitar / deshabilitar) · `?estado=deshabilitados\|todos` | Admin |
| GET | `/api/productos/:id/movimientos` (kárdex) | Todos |
| PUT / DELETE | `/api/productos/:id/imagen` (foto como data URL, máx. 300 KB) · GET `/api/imagenes/producto/:id?v=` (pública, con caché) | Admin / sin sesión |
| GET / PUT | `/api/clientes` · `/api/clientes/codigo/:codigo` | Todos (el % solo lo cambia admin) |
| POST | `/api/clientes` (registrar cliente) | Admin |
| GET | `/api/clientes/:id/historial` (compras, cotizaciones y lo que más se lleva) | Todos |
| PUT | `/api/clientes/:id/estado` · `/api/proveedores/:id/estado` · GET `/api/proveedores/:id/compras` | Admin |
| CRUD | `/api/clasificaciones`, `/api/proveedores` | Admin (consulta de clasificaciones: todos) |
| GET / POST / PUT | `/api/cotizaciones` | Todos |
| POST | `/api/cotizaciones/:id/convertir` · `/api/cotizaciones/:id/cancelar` | Todos |
| GET / POST | `/api/ventas` | Todos |
| POST | `/api/ventas/:id/entregar` · `/api/ventas/:id/solicitud-factura` | Todos |
| GET / POST | `/api/ventas/:id/factura` · `/api/ventas/:id/factura/timbrar` · `/api/ventas/:id/factura/pdf\|xml` | Todos |
| POST | `/api/ventas/:id/factura/cancelar` (motivo 02 o 03) | Admin |
| POST | `/api/ventas/:id/factura/enviar` (Facturama manda el PDF y XML al correo) | Todos |
| GET / POST | `/api/cotizaciones/:id/pdf` · `/api/cotizaciones/:id/enviar` (PDF adjunto por correo) | Todos |
| GET | `/api/sat/catalogos` (regímenes, usos de CFDI, motivos de cancelación) | Todos |
| GET | `/api/facturas` · `/api/facturas/global` · `/api/facturas/global/previa` | Admin |
| POST | `/api/facturas/global` · `/api/facturas/global/:id/cancelar` (motivo 02 o 04) | Admin |
| POST | `/api/ventas/:id/cancelar` | Admin |
| GET / POST | `/api/compras` | Admin |
| GET / POST | `/api/caja` · `/api/caja/abrir` · `/api/caja/movimientos` | Todos (cada quien su caja) |
| GET | `/api/caja/abiertas` | Admin |
| GET / POST | `/api/cortes` | Todos (el capturista ve los suyos) |
| GET / PUT | `/api/configuracion` | Consulta todos, cambio admin |
| GET | `/api/resumen` | Admin |
| GET | `/api/reportes/ventas?agrupar=categoria\|producto\|cliente\|dia\|hora\|empleado\|metodo&cliente=` · `/api/reportes/inventario?vista=existencias\|sin_movimiento\|por_agotarse&dias=` · `/api/bitacora` (y `/exportar?formato=xlsx\|pdf`) | Admin |
| GET / POST / PUT | `/api/usuarios` | Soporte |

## Limitaciones

- Los clientes no tienen acceso al sistema ni compran en línea; no hay pago en línea ni envíos.
- No se muestran imágenes de productos.
- La facturación funciona en **modo de pruebas**: el CFDI se timbra en el sandbox de Facturama con un emisor de prueba del SAT y no tiene validez fiscal. Para facturar de verdad, cada papelería necesitaría su propio CSD (e.firma) y un contrato con el PAC.
- Las cotizaciones nunca se borran: si vencen sin convertirse en venta, quedan como canceladas con su motivo.
- La fidelidad no se calcula sola: el descuento lo asigna el administrador.
- Una sola sucursal.

## Simulación de uso (datos de demostración)

`npm run simular` llena la base con 30 días de operación realista de las papelerías 1, 2 y 3: catálogo de 112 productos en las 4 clasificaciones, 5 proveedores, clientes frecuentes, 2 cajeros por papelería (turno de mañana y de tarde, contraseña `Caja2026xx`), aperturas y cortes de caja, ventas con cambio, pedidos para recoger, cotizaciones (convertidas, vigentes y vencidas), solicitudes de factura, cancelaciones, salidas de efectivo y compras a proveedores. Hoy se simula hasta la hora actual, así que la caja del turno en curso queda abierta. Al final pone las fotos reales de los productos que no tengan foto.

```bash
npm run migrar                                       # si la base ya existía
npm run simular -- --reiniciar                       # base local (.env)
npm run simular -- --env .env.tidb --reiniciar       # base de la nube
npm run cargar-fotos -- --env .env.tidb              # solo las fotos, sin simular nada
```

`--reiniciar` borra antes las ventas, cotizaciones, compras, cajas, kárdex y bitácora de esas papelerías (conserva productos, clientes, proveedores y usuarios). Opciones: `--dias 30`, `--papelerias 1,2`, `--semilla 2026` (misma semilla = mismos datos).

## Facturación de prueba (CFDI 4.0)

1. Crea una cuenta gratuita de sandbox en https://dev.facturama.mx/api/registro
2. Agrega `FACTURAMA_USUARIO` y `FACTURAMA_PASSWORD` en `.env` y en Vercel (Settings → Environment Variables).
3. Descarga los CSD de prueba (https://cdnfacturama.azureedge.net/content/csd-pruebas.zip) y registra el del emisor `EKU9003173C9`:
   `npm run subir-csd -- ruta/EKU9003173C9.cer ruta/EKU9003173C9.key`
4. Si la base ya existía, aplica las migraciones sin borrar datos: `npm run migrar`
5. En **Ventas**, abre la factura de una venta (o usa **Llenar con el receptor de prueba del SAT**, RFC `URE180429TM6`), guarda la solicitud y presiona **Timbrar CFDI de prueba**. Después se descargan el XML y el PDF, y el administrador la puede cancelar con motivo.
6. En **Administración → Facturación** se emite la factura global de un día, semana, quincena o mes con las ventas que no se facturaron a un cliente.

En el sandbox solo se aceptan los RFC de prueba del SAT; los RFC de los clientes de la simulación son inventados, así que esas facturas se quedan como "rechazadas por el PAC".

## Flujo de trabajo en equipo

1. Nunca trabajar directo en `main`. Cada quien crea su rama: `git checkout -b feature/nombre`
2. Commits pequeños y claros.
3. Subir la rama y abrir un **Pull Request** en GitHub; otro integrante lo revisa antes del merge.
4. Antes de empezar a trabajar: `git checkout main && git pull`

## Envío por correo

- **Facturas:** las manda Facturama (botón *Enviar* en la ventana de la factura timbrada); no requiere configuración extra. Facturama permite enviar el mismo CFDI hasta 5 veces cada 12 horas.
- **Cotizaciones:** se mandan en PDF por SMTP. Hay que configurar en Vercel (o en `.env`) `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y, opcional, `SMTP_FROM`. Con Gmail: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER` = la cuenta y `SMTP_PASS` = una *contraseña de aplicación* (requiere verificación en dos pasos). Sin esa configuración el botón avisa y la cotización se puede descargar en PDF.

