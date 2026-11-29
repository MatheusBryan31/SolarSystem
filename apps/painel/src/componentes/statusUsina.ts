import type { StatusUsina } from '../tipos';

// Rótulo e classe de cor de cada status de usina (as classes definem a variável --cor em estilos.css).
export const STATUS_USINA: Record<StatusUsina, { rotulo: string; classe: string }> = {
  ONLINE: { rotulo: 'Online', classe: 'ok' },
  WARNING: { rotulo: 'Atenção', classe: 'atencao' },
  FAULT: { rotulo: 'Falha', classe: 'perigo' },
  OFFLINE: { rotulo: 'Offline', classe: 'desligado' },
  UNKNOWN: { rotulo: 'Sem dados', classe: 'neutro' },
};

// Tolera um status inesperado vindo da API sem quebrar o mapa.
export const statusDaUsina = (status: string) => STATUS_USINA[status as StatusUsina] ?? STATUS_USINA.UNKNOWN;
