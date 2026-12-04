// Fotos reales del catálogo de prueba: database/fotos/<código>.webp (ver database/fotos/CREDITOS.md).
// Se guardan en imagenes_producto para cada producto con ese código, en todas las papelerías indicadas.
// Lo usan cargar-fotos.js, cargar-bd.js y simular-uso.js.
//
// Por defecto NO toca un producto que ya tiene foto (por ejemplo, una que el administrador tomó con el celular);
// con reemplazar: true pone la del catálogo en todos.
const fs = require('fs');
const path = require('path');

const CARPETA = path.join(__dirname, '..', 'database', 'fotos');
const TIPOS = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

// { 'ESC-001': { tipo, datos }, ... }
function leerFotos() {
  const fotos = {};
  for (const archivo of fs.readdirSync(CARPETA)) {
    const ext = path.extname(archivo).toLowerCase();
    if (!TIPOS[ext]) continue;
    fotos[path.basename(archivo, ext)] = { tipo: TIPOS[ext], datos: fs.readFileSync(path.join(CARPETA, archivo)) };
  }
  return fotos;
}

// conn: conexión de mysql2/promise ya apuntando a papeleria_crcasa.
// Devuelve { puestas: fotos guardadas, conFoto: productos que ya tenían foto y se respetaron }
async function cargarFotos(conn, { papelerias = null, reemplazar = false } = {}) {
  const fotos = leerFotos();
  const codigos = Object.keys(fotos);
  if (!codigos.length) return { puestas: 0, conFoto: 0 };

  const [prods] = await conn.query(
    `SELECT p.id_producto, p.codigo, (i.id_producto IS NOT NULL) AS tiene
     FROM productos p LEFT JOIN imagenes_producto i ON i.id_producto = p.id_producto
     WHERE p.codigo IN (?) ${papelerias ? 'AND p.id_papeleria IN (?)' : ''}`,
    papelerias ? [codigos, papelerias] : [codigos]);

  const conFoto = prods.filter((p) => Number(p.tiene)).length;
  const pendientes = prods.filter((p) => reemplazar || !Number(p.tiene));
  // En lotes para no mandar un paquete enorme a la base (cada foto pesa ~15 KB)
  for (let i = 0; i < pendientes.length; i += 25) {
    const lote = pendientes.slice(i, i + 25);
    await conn.query(
      `INSERT INTO imagenes_producto (id_producto, tipo, datos, actualizado) VALUES ${lote.map(() => '(?, ?, ?, NOW())').join(', ')}
       ON DUPLICATE KEY UPDATE tipo = VALUES(tipo), datos = VALUES(datos), actualizado = NOW()`,
      lote.flatMap((p) => [p.id_producto, fotos[p.codigo].tipo, fotos[p.codigo].datos]));
  }
  return { puestas: pendientes.length, conFoto: reemplazar ? 0 : conFoto };
}

module.exports = { cargarFotos, leerFotos, CARPETA };
