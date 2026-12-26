export const MOD_ID = 'ai-war';
export const MOD_VERSION = '1.0.0';
export const MOD_NAME = 'Эпоха 2: Война ИИ';

export const AI_COLORS = {
  panel: 'rgba(12, 18, 28, 0.88)',
  border: 'rgba(139, 233, 253, 0.35)',
  accent: '#8be9fd',
  gold: '#ffc43d',
  danger: '#ff5c5c',
  ok: '#63d68b',
};

export const AI_TERRITORY = { x0: 22, x1: 27, y0: 11, y1: 17 };

export const STAGE_COLORS = ['#8be9fd', '#63d68b', '#ffc43d', '#ff7a59'];

export function fmtMoney(n) {
  const v = Math.round(Number(n) || 0);
  return `$${String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
}

export function fmtKw(n) {
  const v = Number(n) || 0;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} МВт`;
  return `${Math.round(v)} кВт`;
}

export function fmtTime(n) {
  const v = Math.max(0, Number(n) || 0);
  return v >= 10 ? `${Math.ceil(v)} с` : `${v.toFixed(1)} с`;
}
