// Pone las fotos reales del catálogo (database/fotos) a los productos que todavía no tienen foto,
// sin borrar nada más. Se puede correr las veces que sea.
// Uso: npm run cargar-fotos                              -> base de .env, todas las papelerías
//      npm run cargar-fotos -- --env .env.tidb           -> base de la nube
//      Opciones: --papelerias 1,2   --reemplazar (también cambia las fotos que ya tenían)
const path = require('path');
const args = process.argv.slice(2);
const opcion = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
require('dotenv').config({ path: path.resolve(__dirname, '..', opcion('env') || '.env') });
const pool = require('../src/config/db');
const { cargarFotos } = require('./fotos-catalogo');

(async () => {
  const papelerias = opcion('papelerias') ? opcion('papelerias').split(',').map(Number) : null;
  const r = await cargarFotos(pool, { papelerias, reemplazar: args.includes('--reemplazar') });
  console.log(`Fotos puestas: ${r.puestas}${r.conFoto ? ` · ${r.conFoto} productos ya tenían foto y no se tocaron (usa --reemplazar para cambiarlas)` : ''}`);
})().catch((e) => {
  console.error('Error:', e.code === 'ER_NO_SUCH_TABLE' ? 'falta la tabla de fotos; corre primero npm run migrar' : e.message);
  process.exitCode = 1;
}).finally(() => pool.end());
