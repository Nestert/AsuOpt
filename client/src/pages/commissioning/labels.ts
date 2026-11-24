import type { CommissioningReleaseSignal } from '../../../../server/src/contracts/commissioning';

export const dateText = (date: string) => new Date(date).toLocaleString('ru-RU');
export const releaseLabel = (release: { number: number; name: string }) => `Выпуск № ${release.number} · ${release.name}`;
export const signalLabel = (signal: CommissioningReleaseSignal) =>
  `${signal.designation} · ${signal.name ?? signal.definitionName} · ${signal.ioType}`;
