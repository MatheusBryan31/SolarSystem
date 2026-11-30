# 1. Visão geral do sistema

## O que é

Uma plataforma web para gerenciar e monitorar usinas fotovoltaicas: clientes, usinas, inversores, medições, alarmes e relatórios, com três perfis (ADMIN, OPERATOR, CLIENT).

## Por que existe / por que foi usado

Para reunir dados que ficariam espalhados e dar a cada pessoa só o que ela pode ver. Escolhemos uma API separada do painel para que **as regras e a segurança fiquem no servidor** (o painel é só interface).

## Onde está

- `apps/api` (NestJS): regras, segurança, banco. `apps/painel` (React): telas. `docs/`: documentação.
- Ponto de entrada da API: `apps/api/src/main.ts` e `app.module.ts`; do painel: `apps/painel/src/main.tsx` e `App.tsx` (rotas).

## Como funciona (resumo de uma operação)

Tela → `src/api.ts` (`fetch` com cookie + cabeçalho CSRF) → API: guards (sessão e perfil) → validação Zod → service (regra + transação) → PostgreSQL → resposta → tela. O fluxo completo está em [ARQUITETURA.md](../ARQUITETURA.md#fluxo-de-uma-requisição-exemplo-cadastrar-usina).

## Como se relaciona com outras partes

É o mapa para os demais temas: autenticação (02), autorização (03), banco (04), validação/HTTP (05), testes (06).

## Exemplo do código real

`apps/api/src/auth/auth.module.ts` registra os dois guards como **globais** (`APP_GUARD`): toda rota é protegida por padrão e só as marcadas `@Public()` escapam. É a ideia central de "negar por padrão".

## Possíveis perguntas e respostas

- **Qual o fluxo principal do sistema?** Operador entra, cadastra cliente, cadastra usina (CEP verificado), adiciona inversor do catálogo, o provedor DEMO gera medições, o sistema calcula alarmes e emite relatórios.
- **O que é real e o que é simulado?** Real: interface↔API, persistência no PostgreSQL, regras de negócio e alarmes. Simulada: **a origem das medições** (provedor DEMO).
- **Por que dividir em API e painel?** Separação de responsabilidades: segurança e regras no servidor; qualquer cliente (inclusive o Postman) passa pelas mesmas regras.
