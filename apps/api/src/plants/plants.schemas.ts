import { HealthStatus, InstallationType } from '@prisma/client';
import { z } from 'zod';
import { normalizarCep } from '../cep/cep.service';
import { metadataSchema } from './plant-domain';
import { BRAZILIAN_STATES, TIPOS_DE_INSTALACAO_ATUAIS, plantDetailsSchema } from './plant-details';

export const listarUsinasSchema = z.object({
  busca: z.string().trim().optional(),
  status: z.enum(HealthStatus, 'Status inválido').optional(),
  // Filtro por cliente: só tem efeito para ADMIN/OPERATOR (CLIENT já é restrito ao próprio cadastro).
  clientId: z.string().uuid('Cliente inválido').optional(),
  pagina: z.coerce.number().int().min(1).default(1),
  porPagina: z.coerce.number().int().min(1).max(100).default(20),
});

// Vínculo comercial é administrado pelo SolarSystem; nunca vem do adaptador.
// Metadados manuais usam overrides. Telemetria continua exclusiva da fonte ativa.
export const vincularClienteSchema = z.strictObject({
  clientId: z.string().uuid('Selecione um cliente responsável válido'),
});

export type ListarUsinasDto = z.infer<typeof listarUsinasSchema>;
export type VincularClienteDto = z.infer<typeof vincularClienteSchema>;

/*
 * CAMPOS OBRIGATÓRIOS do cadastro de usina. Cada regra tem a mensagem do campo, que a API devolve em
 * `erros: [{ campo, mensagem }]` para o formulário apontar o campo exato. A criação exige todos;
 * a edição só aplica as mesmas regras aos campos ENVIRADOS (registros antigos incompletos continuam
 * editáveis sem que o usuário precise preencher tudo de uma vez) e nunca aceita limpar um deles.
 */
const nome = z
  .string({ error: 'Informe o nome da usina' })
  .trim()
  .min(2, 'Informe o nome da usina (mínimo de 2 caracteres)')
  .max(160, 'O nome da usina pode ter até 160 caracteres');
const potencia = z
  .number({ error: 'Informe a potência instalada (kWp)' })
  .finite('Informe uma potência instalada válida')
  .positive('A potência instalada deve ser maior que zero');
// Novos cadastros: só os tipos atuais (Telhado e Solo). Requisições diretas com tipos descontinuados são recusadas.
const tipo = z.enum(TIPOS_DE_INSTALACAO_ATUAIS, {
  error: (problema) =>
    problema.input === undefined
      ? 'Selecione o tipo de instalação'
      : 'Tipo de instalação inválido. Escolha Telhado ou Solo.',
});
// Edição: aceita qualquer valor do enum no esquema; o serviço só deixa passar um tipo descontinuado
// se for exatamente o que a usina já tem (registro antigo reenviado sem alteração).
const tipoNaEdicao = z.enum(InstallationType, { error: 'Selecione o tipo de instalação' });
// O CEP sai normalizado (8 dígitos). A existência é conferida na consulta externa, no serviço.
const cep = z.string({ error: 'Informe o CEP' }).transform((valor, contexto) => {
  const digitos = normalizarCep(valor);
  if (!digitos) {
    contexto.addIssue({ code: 'custom', message: 'CEP inválido. Use o formato 00000-000.' });
    return z.NEVER;
  }
  return digitos;
});
const logradouro = z
  .string({ error: 'Informe o logradouro' })
  .trim()
  .min(1, 'Informe o logradouro')
  .max(200, 'O logradouro pode ter até 200 caracteres');
const cidade = z
  .string({ error: 'Informe a cidade' })
  .trim()
  .min(1, 'Informe a cidade')
  .max(120, 'A cidade pode ter até 120 caracteres');
const uf = z
  .string({ error: 'Informe a UF' })
  .trim()
  .toUpperCase()
  .pipe(z.enum(BRAZILIAN_STATES, { error: 'UF inválida' }));
const latitude = z
  .number({ error: 'Informe a latitude' })
  .finite('Informe uma latitude válida')
  .min(-90, 'A latitude deve estar entre -90 e 90')
  .max(90, 'A latitude deve estar entre -90 e 90');
const longitude = z
  .number({ error: 'Informe a longitude' })
  .finite('Informe uma longitude válida')
  .min(-180, 'A longitude deve estar entre -180 e 180')
  .max(180, 'A longitude deve estar entre -180 e 180');

const semCoordenadaNula = (corpo: { latitude?: number; longitude?: number }, contexto: z.RefinementCtx) => {
  // 0,0 é o valor típico de "não preenchido": nunca é aceito como localização de uma usina.
  if (corpo.latitude === 0 && corpo.longitude === 0)
    contexto.addIssue({
      code: 'custom',
      path: ['latitude'],
      message: 'As coordenadas 0, 0 não são aceitas como localização da usina',
    });
};

export const criarUsinaSchema = z
  .object({
    ...plantDetailsSchema.shape, // opcionais: potência nominal, inclinação, início, número, complemento, observações
    name: nome,
    capacityKwp: potencia,
    installationType: tipo,
    postalCode: cep,
    street: logradouro,
    city: cidade,
    state: uf,
    latitude,
    longitude,
    clientId: z
      .string({ error: 'Selecione um cliente responsável' })
      .uuid('Selecione um cliente responsável válido'),
  })
  .strict()
  .superRefine(semCoordenadaNula);

export const editarUsinaSchema = metadataSchema
  .partial()
  .extend({
    ...plantDetailsSchema.shape,
    // Os campos obrigatórios podem ser alterados, mas não removidos nem esvaziados.
    name: nome.optional(),
    capacityKwp: potencia.optional(),
    installationType: tipoNaEdicao.optional(),
    postalCode: cep.optional(),
    street: logradouro.optional(),
    city: cidade.optional(),
    state: uf.optional(),
    latitude: latitude.optional(),
    longitude: longitude.optional(),
    revision: z.number().int().nonnegative(),
    useRemote: z
      .array(z.enum(['name', 'city', 'state', 'capacityKwp']))
      .max(4)
      .default([]),
  })
  .strict()
  .superRefine(semCoordenadaNula)
  .refine(
    (body) =>
      Object.keys(body).some((key) => !['revision', 'useRemote'].includes(key)) || body.useRemote.length > 0,
    'Informe os campos a alterar',
  );
export const vincularPlataformaSchema = z
  .object({
    integrationId: z.string().uuid(),
    externalId: z.string().min(1).max(300),
    revision: z.number().int().nonnegative(),
    discoveryRevision: z.number().int().nonnegative().optional(),
  })
  .strict();
export const desvincularPlataformaSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type CriarUsinaDto = z.infer<typeof criarUsinaSchema>;
export type EditarUsinaDto = z.infer<typeof editarUsinaSchema>;
export type VincularPlataformaDto = z.infer<typeof vincularPlataformaSchema>;
export type DesvincularPlataformaDto = z.infer<typeof desvincularPlataformaSchema>;
