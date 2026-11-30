const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Funções puras do navegador (sem React). O Node executa o .ts removendo os tipos.
let v;
before(async () => {
  v = await import(pathToFileURL(path.resolve(__dirname, '../src/validacaoInversor.ts')).href);
});

const catalogo = [
  { manufacturer: 'Demonstrativo', model: 'DEMO-5K' },
  { manufacturer: 'Demonstrativo', model: 'DEMO-10K' },
];

test('modelo precisa estar no catálogo e a série é obrigatória', () => {
  assert.deepEqual(v.validarInversor('Demonstrativo|DEMO-5K', 'SN-1', catalogo), {});
  assert.deepEqual(v.validarInversor('', '', catalogo), {
    modelo: 'Escolha um dos modelos do catálogo.',
    serie: 'Informe o número de série.',
  });
  assert.ok(v.validarInversor('Outro|X', 'SN-1', catalogo).modelo);
});

test('série: ASCII imprimível e até 160 caracteres', () => {
  assert.equal(v.validarSerie('AB-123.x'), null);
  assert.ok(v.validarSerie('   '));
  assert.ok(v.validarSerie('série'));
  assert.ok(v.validarSerie('x'.repeat(161)));
  assert.equal(v.validarSerie('x'.repeat(160)), null);
});

test('registro antigo fora do catálogo é aceito só quando o modelo não muda', () => {
  assert.ok(v.validarInversor('Antigo|X-1', 'SN-1', catalogo).modelo);
  assert.deepEqual(v.validarInversor('Antigo|X-1', 'SN-1', catalogo, true), {});
});
