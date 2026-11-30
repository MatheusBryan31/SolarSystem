// Apoio dos testes de interface do cadastro de usina: CEP simulado e preenchimento completo.

// Base de CEPs dos testes: o serviço externo nunca é chamado. Qualquer outro CEP cai em Almenara/MG.
const ENDERECOS = {
  39900000: { cep: '39900000', logradouro: null, bairro: null, cidade: 'Almenara', uf: 'MG' },
  1001000: { cep: '01001000', logradouro: 'Praça da Sé', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP' },
  69900000: { cep: '69900000', logradouro: null, bairro: null, cidade: 'Rio Branco', uf: 'AC' },
};
const enderecoDoCep = (cep) =>
  ENDERECOS[Number(cep)] ?? { cep, logradouro: null, bairro: null, cidade: 'Almenara', uf: 'MG' };

// Preenche TODOS os campos obrigatórios. O CEP é digitado, consultado e só então o resto é completado.
async function preencherCadastro(page, o = {}) {
  const {
    nome = 'Usina Nova',
    potencia = '25',
    tipo = 'ROOFTOP',
    cep = '39900-000',
    rua = 'Rua Solar',
    latitude = '-16.18',
    longitude = '-40.69',
    cliente = 'c1',
  } = o;
  await page.getByLabel('Nome Usina', { exact: true }).fill(nome);
  await page.getByLabel('Potência instalada (kWp)', { exact: true }).fill(potencia);
  await page.getByLabel('Tipo de instalação').selectOption(tipo);
  await page.getByLabel('CEP', { exact: true }).fill(cep);
  await page.getByText('CEP encontrado').waitFor();
  const campoRua = page.getByLabel('Logradouro', { exact: true });
  if (!(await campoRua.inputValue())) await campoRua.fill(rua);
  await page.getByLabel('Latitude', { exact: true }).fill(latitude);
  await page.getByLabel('Longitude', { exact: true }).fill(longitude);
  await page.getByLabel('Cliente responsável', { exact: true }).selectOption(cliente);
}

module.exports = { ENDERECOS, enderecoDoCep, preencherCadastro };
