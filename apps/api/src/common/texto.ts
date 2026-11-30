// Para comparar nomes (cidades, por exemplo) ignorando acentos, maiúsculas e espaços nas pontas.
export const semAcento = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
