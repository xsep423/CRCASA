// Las fotos reales del catálogo de prueba: cada producto de la simulación y del seed tiene la suya,
// pesa lo que acepta la API y tiene sus créditos de licencia.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { CATALOGO } = require('../scripts/datos-simulacion');
const { leerFotos, CARPETA } = require('../scripts/fotos-catalogo');

const fotos = leerFotos();
const codigos = Object.values(CATALOGO).flat().map((p) => p[0]);

test('cada producto del catálogo de la simulación tiene foto', () => {
  assert.deepEqual(codigos.filter((c) => !fotos[c]), []);
});

test('los productos del seed tienen foto', () => {
  const seed = fs.readFileSync(path.join(__dirname, '..', 'database', 'seed.sql'), 'utf8');
  const enSeed = [...new Set(seed.match(/'[A-Z]{3}-\d{3}'/g).map((c) => c.slice(1, -1)))];
  assert.deepEqual(enSeed.filter((c) => !fotos[c]), []);
});

test('las fotos son WebP y caben en el límite de la API (300 KB)', () => {
  for (const [codigo, f] of Object.entries(fotos)) {
    assert.equal(f.datos.subarray(8, 12).toString(), 'WEBP', codigo);
    assert.ok(f.datos.length < 300 * 1024, codigo);
  }
});

test('cada foto tiene sus créditos', () => {
  const creditos = fs.readFileSync(path.join(CARPETA, 'CREDITOS.md'), 'utf8');
  assert.deepEqual(Object.keys(fotos).filter((c) => !creditos.includes(`| ${c} |`)), []);
});
