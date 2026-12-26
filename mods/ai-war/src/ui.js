/**
 * HUD-панель «Эпоха 2: Война ИИ»: серверы, ПВО, дроны, ракеты и переход в Эпоху 2.
 * Панель самодостаточна: стили и разметка создаются в JS, в файлы игры не встраиваются.
 */
import {
  AI_STAGES,
  AA_LEVELS,
  AA_SPEED,
  DRONE_LEVELS,
  MISSILE_TYPES,
  ERA2_GOAL,
} from '@shared/aiWar.js';
import { fmtMoney, fmtKw, fmtTime } from './config.js';

const STYLE_ID = 'aiw-style';

function injectStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.aiw-root{position:fixed;left:14px;top:84px;z-index:45;width:330px;max-width:calc(100vw - 28px);max-height:calc(100vh - 160px);display:flex;flex-direction:column;background:rgba(10,16,26,.9);border:1px solid rgba(139,233,253,.35);border-radius:14px;box-shadow:0 12px 34px rgba(0,0,0,.45);color:#e8f3ff;font:12px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;backdrop-filter:blur(8px);overflow:hidden}
.aiw-root.is-collapsed .aiw-body{display:none}
.aiw-root.is-hidden{display:none!important}
.aiw-hide{border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#cfe9ff;border-radius:8px;padding:2px 8px;cursor:pointer;font-size:13px;line-height:1.2}
.aiw-hide:hover{background:rgba(255,92,92,.25);border-color:rgba(255,92,92,.55);color:#ffd0d0}
.aiw-reopen{position:fixed;left:14px;top:84px;z-index:45;display:none;align-items:center;gap:6px;padding:7px 12px;border-radius:999px;border:1px solid rgba(139,233,253,.4);background:rgba(10,16,26,.88);color:#dff7ff;font:700 12px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;cursor:pointer;box-shadow:0 8px 22px rgba(0,0,0,.4);backdrop-filter:blur(6px)}
.aiw-reopen:hover{background:rgba(20,38,56,.95);border-color:#8be9fd}
.aiw-reopen.is-visible{display:inline-flex}
.aiw-head{display:flex;align-items:center;gap:8px;padding:9px 11px;background:linear-gradient(90deg,rgba(139,233,253,.16),rgba(255,196,61,.08));border-bottom:1px solid rgba(139,233,253,.2);cursor:default}
.aiw-title{font-weight:800;font-size:13px;letter-spacing:.2px;flex:1;color:#dff7ff}
.aiw-collapse{border:1px solid rgba(139,233,253,.3);background:rgba(255,255,255,.06);color:#cfe9ff;border-radius:8px;padding:2px 8px;cursor:pointer;font-size:12px}
.aiw-body{padding:10px 11px 12px;overflow:auto;display:flex;flex-direction:column;gap:9px}
.aiw-banner{padding:6px 8px;border-radius:8px;background:rgba(255,196,61,.14);border:1px solid rgba(255,196,61,.4);color:#ffe3a3;font-weight:700;text-align:center}
.aiw-hint{padding:8px;border-radius:8px;background:rgba(139,233,253,.08);border:1px dashed rgba(139,233,253,.3);color:#bfe6f5}
.aiw-stats{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.aiw-stat{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:5px 7px}
.aiw-stat b{display:block;font-size:13px;color:#fff}
.aiw-stat span{font-size:10px;color:#9fb3c8;text-transform:uppercase;letter-spacing:.4px}
.aiw-sec{display:flex;flex-direction:column;gap:5px}
.aiw-sec-title{display:flex;align-items:center;justify-content:space-between;font-weight:800;font-size:11px;color:#9fd8ea;text-transform:uppercase;letter-spacing:.5px}
.aiw-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.aiw-item{display:flex;align-items:center;gap:6px;padding:5px 7px;border-radius:8px;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.08)}
.aiw-item-main{flex:1;min-width:0}
.aiw-item-name{font-weight:700;color:#eaf6ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aiw-item-sub{font-size:10px;color:#9fb3c8}
.aiw-btn{border:1px solid rgba(139,233,253,.35);background:rgba(139,233,253,.12);color:#dff7ff;border-radius:8px;padding:5px 8px;cursor:pointer;font:inherit;font-weight:700;white-space:nowrap}
.aiw-btn:hover:not(:disabled){background:rgba(139,233,253,.24)}
.aiw-btn:disabled{opacity:.42;cursor:not-allowed}
.aiw-btn--gold{border-color:rgba(255,196,61,.5);background:rgba(255,196,61,.14);color:#ffe3a3}
.aiw-btn--gold:hover:not(:disabled){background:rgba(255,196,61,.26)}
.aiw-btn--danger{border-color:rgba(255,92,92,.55);background:rgba(255,92,92,.15);color:#ffd0d0}
.aiw-btn--danger:hover:not(:disabled){background:rgba(255,92,92,.28)}
.aiw-btn--on{background:rgba(255,196,61,.3);border-color:#ffc43d;color:#fff}
.aiw-select{flex:1;min-width:110px;background:#101a28;color:#e8f3ff;border:1px solid rgba(139,233,253,.3);border-radius:8px;padding:5px 6px;font:inherit}
.aiw-log{display:flex;flex-direction:column;gap:3px;max-height:74px;overflow:hidden}
.aiw-log-line{font-size:10px;color:#a9c4d6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aiw-era2{position:fixed;inset:0;z-index:1200;display:none;align-items:center;justify-content:center;background:rgba(3,8,16,.72);backdrop-filter:blur(4px)}
.aiw-era2.is-open{display:flex}
.aiw-era2-card{width:min(520px,calc(100vw - 32px));background:linear-gradient(160deg,#0d1a2b,#10131f);border:1px solid rgba(255,196,61,.55);border-radius:18px;padding:22px 24px;box-shadow:0 24px 70px rgba(0,0,0,.6);color:#e8f3ff;font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.aiw-era2-card h2{margin:0 0 8px;font-size:24px;color:#ffc43d}
.aiw-era2-card p{margin:0 0 10px;color:#cfe2f0}
.aiw-era2-card ul{margin:0 0 16px;padding-left:18px;color:#bfe6f5}
.aiw-era2-card li{margin-bottom:4px}
.aiw-era2-actions{display:flex;justify-content:flex-end;gap:8px}
.aiw-era2-actions .aiw-btn{font-size:14px;padding:9px 16px}
`;
  document.head.appendChild(style);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function createAiWarUi({ onAction } = {}) {
  injectStyle();
  const root = el('div', 'aiw-root');
  root.id = 'aiw-root';

  const head = el('div', 'aiw-head');
  const title = el('div', 'aiw-title', '⚡ Эпоха 2: Война ИИ');
  const collapse = el('button', 'aiw-collapse', '—');
  collapse.type = 'button';
  collapse.title = 'Свернуть/развернуть панель';
  collapse.addEventListener('click', () => {
    root.classList.toggle('is-collapsed');
    collapse.textContent = root.classList.contains('is-collapsed') ? '+' : '—';
  });
  const HIDDEN_KEY = 'amperia_aiw_hidden_v1';
  let hidden = false;
  try {
    hidden = localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    hidden = false;
  }
  const hideBtn = el('button', 'aiw-hide', '×');
  hideBtn.type = 'button';
  hideBtn.title = 'Скрыть панель (останется маленькая кнопка «ИИ»)';
  const reopen = el('button', 'aiw-reopen', '⚡ ИИ');
  reopen.type = 'button';
  reopen.title = 'Открыть панель «Эпоха 2: Война ИИ»';
  let unlockedNow = false;
  const applyVisibility = () => {
    root.classList.toggle('is-hidden', hidden || !unlockedNow);
    reopen.classList.toggle('is-visible', hidden && unlockedNow);
  };
  hideBtn.addEventListener('click', () => {
    hidden = true;
    try {
      localStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      /* ignore */
    }
    applyVisibility();
  });
  reopen.addEventListener('click', () => {
    hidden = false;
    try {
      localStorage.setItem(HIDDEN_KEY, '0');
    } catch {
      /* ignore */
    }
    applyVisibility();
  });
  head.append(title, hideBtn, collapse);

  const body = el('div', 'aiw-body');
  const banner = el('div', 'aiw-banner', 'ЭПОХА 2: питайте ИИ и ломайте инфраструктуру соперников');
  banner.style.display = 'none';
  const hint = el('div', 'aiw-hint');
  const content = el('div', 'aiw-content');
  content.style.display = 'none';
  content.style.flexDirection = 'column';
  content.style.gap = '9px';

  const stats = el('div', 'aiw-stats');
  const statIncome = el('div', 'aiw-stat');
  const statIncomeB = el('b', '', '+$0/с');
  const statIncomeS = el('span', '', 'доход ИИ');
  statIncome.append(statIncomeB, statIncomeS);
  const statPower = el('div', 'aiw-stat');
  const statPowerB = el('b', '', '0 / 0 кВт');
  const statPowerS = el('span', '', 'питание ИИ');
  statPower.append(statPowerB, statPowerS);
  const statMult = el('div', 'aiw-stat');
  const statMultB = el('b', '', '×1.00');
  const statMultS = el('span', '', 'множитель города');
  statMult.append(statMultB, statMultS);
  const statEra = el('div', 'aiw-stat');
  const statEraB = el('b', '', 'Эпоха 1');
  const statEraS = el('span', '', 'цель');
  statEra.append(statEraB, statEraS);
  stats.append(statIncome, statPower, statMult, statEra);

  const serversSec = el('div', 'aiw-sec');
  const serversTitle = el('div', 'aiw-sec-title');
  serversTitle.append(el('span', '', 'ИИ-серверы'));
  const buildAiBtn = el('button', 'aiw-btn aiw-btn--gold', `+ Сервер ${fmtMoney(AI_STAGES[0].cost)}`);
  buildAiBtn.type = 'button';
  buildAiBtn.dataset.act = 'build_ai';
  serversTitle.append(buildAiBtn);
  const serversList = el('div', 'aiw-sec');
  serversSec.append(serversTitle, serversList);

  const aaSec = el('div', 'aiw-sec');
  const aaTitle = el('div', 'aiw-sec-title');
  aaTitle.append(el('span', '', 'ПВО'));
  const buildAaBtn = el('button', 'aiw-btn', `+ ПВО ${fmtMoney(AA_LEVELS[0].cost)}`);
  buildAaBtn.type = 'button';
  buildAaBtn.dataset.act = 'build_aa';
  aaTitle.append(buildAaBtn);
  const aaSpeedRow = el('div', 'aiw-row');
  aaSpeedRow.append(el('span', 'aiw-item-sub', 'Скорость стрельбы:'));
  for (const key of [1, 2, 3]) {
    const b = el('button', 'aiw-btn', `${AA_SPEED[key].mult}×`);
    b.type = 'button';
    b.dataset.act = 'set_aa_speed';
    b.dataset.speed = String(key);
    b.title = AA_SPEED[key].name;
    aaSpeedRow.append(b);
  }
  const aaList = el('div', 'aiw-sec');
  aaSec.append(aaTitle, aaSpeedRow, aaList);

  const droneSec = el('div', 'aiw-sec');
  const droneTitle = el('div', 'aiw-sec-title');
  droneTitle.append(el('span', '', 'Дроны'));
  const droneUpBtn = el('button', 'aiw-btn', 'Прокачать');
  droneUpBtn.type = 'button';
  droneUpBtn.dataset.act = 'upgrade_drone';
  droneTitle.append(droneUpBtn);
  const droneInfo = el('div', 'aiw-item-sub', 'Дроны не прокачаны');
  const droneRow = el('div', 'aiw-row');
  const targetSelect = el('select', 'aiw-select');
  targetSelect.id = 'aiw-target';
  const launchDroneBtn = el('button', 'aiw-btn aiw-btn--danger', 'Запустить дрон');
  launchDroneBtn.type = 'button';
  launchDroneBtn.dataset.act = 'launch_drone';
  droneRow.append(targetSelect, launchDroneBtn);
  droneSec.append(droneTitle, droneInfo, droneRow);

  const missileSec = el('div', 'aiw-sec');
  const missileTitle = el('div', 'aiw-sec-title');
  missileTitle.append(el('span', '', 'Ракеты'));
  const missileRow = el('div', 'aiw-row');
  const launchBallisticBtn = el('button', 'aiw-btn aiw-btn--danger', `Баллистика ${fmtMoney(MISSILE_TYPES.ballistic.cost)}`);
  launchBallisticBtn.type = 'button';
  launchBallisticBtn.dataset.act = 'launch_missile';
  launchBallisticBtn.dataset.kind = 'ballistic';
  const launchOreshnikBtn = el('button', 'aiw-btn aiw-btn--danger', `Орешник ${fmtMoney(MISSILE_TYPES.oreshnik.cost)}`);
  launchOreshnikBtn.type = 'button';
  launchOreshnikBtn.dataset.act = 'launch_missile';
  launchOreshnikBtn.dataset.kind = 'oreshnik';
  missileRow.append(launchBallisticBtn, launchOreshnikBtn);
  const missileInfo = el('div', 'aiw-item-sub', 'Баллистика — с ИИ-2, Орешник — с ИИ-4');
  missileSec.append(missileTitle, missileRow, missileInfo);

  const logSec = el('div', 'aiw-sec');
  const logTitle = el('div', 'aiw-sec-title');
  logTitle.append(el('span', '', 'Сводка'));
  const logBox = el('div', 'aiw-log');
  logSec.append(logTitle, logBox);

  content.append(stats, serversSec, aaSec, droneSec, missileSec, logSec);
  body.append(banner, hint, content);
  root.append(head, body);
  if (typeof document !== 'undefined' && document.body) document.body.append(reopen);

  // Оверлей перехода в Эпоху 2.
  const era2 = el('div', 'aiw-era2');
  const card = el('div', 'aiw-era2-card');
  card.append(el('h2', '', 'Эпоха 2: Война ИИ'));
  card.append(
    el(
      'p',
      '',
      `Ты заработал ${fmtMoney(ERA2_GOAL / 5)} и победил. Но энергия не заканчивается — начинается Эпоха 2: цель ${fmtMoney(ERA2_GOAL)}.`,
    ),
  );
  const ul = document.createElement('ul');
  for (const line of [
    'На правом берегу открылась территория ИИ — строй там ИИ-серверы (4 стадии).',
    'Каждый сервер требует энергии из твоей сети: чем мощнее модель, тем больше кВт и дохода.',
    'Ставь ПВО, качай дронов и запускай ракеты по соперникам — они режут доход их городов.',
    'Следи за питанием: если энергии не хватает, ИИ платит только за то, что получил.',
  ]) {
    ul.append(el('li', '', line));
  }
  card.append(ul);
  const era2Actions = el('div', 'aiw-era2-actions');
  const era2Btn = el('button', 'aiw-btn aiw-btn--gold', 'Продолжить →');
  era2Btn.type = 'button';
  era2Btn.dataset.act = 'continue_era2';
  era2Actions.append(era2Btn);
  card.append(era2Actions);
  era2.append(card);

  let snapshot = null;
  let sig = '';
  let busy = false;

  const act = async (action) => {
    if (busy) return;
    busy = true;
    try {
      await onAction?.(action);
    } finally {
      busy = false;
      refresh();
    }
  };

  root.addEventListener('click', (ev) => {
    const btn = ev.target?.closest?.('[data-act]');
    if (!btn || btn.disabled) return;
    const type = btn.dataset.act;
    if (type === 'build_ai') act({ type: 'build_ai' });
    else if (type === 'upgrade_ai') act({ type: 'upgrade_ai', id: btn.dataset.id });
    else if (type === 'build_aa') act({ type: 'build_aa' });
    else if (type === 'upgrade_aa') act({ type: 'upgrade_aa', id: btn.dataset.id });
    else if (type === 'set_aa_speed') act({ type: 'set_aa_speed', speed: Number(btn.dataset.speed) });
    else if (type === 'upgrade_drone') act({ type: 'upgrade_drone' });
    else if (type === 'launch_drone') {
      const targetId = targetSelect.value;
      if (targetId) act({ type: 'launch_drone', targetId });
    } else if (type === 'launch_missile') {
      const targetId = targetSelect.value;
      if (targetId) act({ type: 'launch_missile', kind: btn.dataset.kind, targetId });
    }
  });

  era2.addEventListener('click', (ev) => {
    const btn = ev.target?.closest?.('[data-act="continue_era2"]');
    if (!btn || btn.disabled) return;
    act({ type: 'continue_era2' });
  });

  function buildLists(self, rivals) {
    const cash = Number(snapshot?.self?.cash) || 0;
    // Серверы.
    serversList.textContent = '';
    const servers = self.servers || [];
    if (!servers.length) {
      serversList.append(el('div', 'aiw-item-sub', 'Серверов пока нет. Построй первый — он начнёт приносить доход после стройки.'));
    }
    for (const s of servers) {
      const item = el('div', 'aiw-item');
      const main = el('div', 'aiw-item-main');
      const stage = s.status === 'ready' ? s.stage : s.targetStage || s.stage || 1;
      const def = AI_STAGES[Math.max(0, Math.min(AI_STAGES.length - 1, stage - 1))];
      main.append(el('div', 'aiw-item-name', `${def.short} · ${def.name}`));
      const sub = el('div', 'aiw-item-sub');
      sub.dataset.timerFor = `ai:${s.id}`;
      main.append(sub);
      item.append(main);
      if (s.status === 'ready' && s.stage < AI_STAGES.length) {
        const next = AI_STAGES[s.stage];
        const b = el('button', 'aiw-btn aiw-btn--gold', `→ ${next.short} ${fmtMoney(next.cost)}`);
        b.type = 'button';
        b.dataset.act = 'upgrade_ai';
        b.dataset.id = s.id;
        b.dataset.needCash = String(next.cost);
        b.disabled = cash < next.cost;
        item.append(b);
      } else if (s.status !== 'ready') {
        item.append(el('span', 'aiw-item-sub', s.status === 'building' ? 'стройка' : 'апгрейд'));
      } else {
        item.append(el('span', 'aiw-item-sub', 'MAX'));
      }
      serversList.append(item);
    }

    // ПВО.
    aaList.textContent = '';
    const aa = self.aa || [];
    if (!aa.length) aaList.append(el('div', 'aiw-item-sub', 'ПВО не установлено — дроны и ракеты соперников пройдут беспрепятственно.'));
    for (const a of aa) {
      const item = el('div', 'aiw-item');
      const main = el('div', 'aiw-item-main');
      const def = AA_LEVELS[Math.max(0, Math.min(AA_LEVELS.length - 1, (a.level || 1) - 1))];
      main.append(el('div', 'aiw-item-name', `${def.name} · ур. ${a.level}`));
      main.append(el('div', 'aiw-item-sub', `урон ${def.damage} · радиус ${def.range} · ${(def.cooldown / (AA_SPEED[self.aaSpeed || 1]?.mult || 1)).toFixed(2)} с`));
      item.append(main);
      if ((a.level || 1) < AA_LEVELS.length) {
        const next = AA_LEVELS[a.level || 1];
        const b = el('button', 'aiw-btn', `Улучшить ${fmtMoney(next.cost)}`);
        b.type = 'button';
        b.dataset.act = 'upgrade_aa';
        b.dataset.id = a.id;
        b.dataset.needCash = String(next.cost);
        b.disabled = cash < next.cost;
        item.append(b);
      } else {
        item.append(el('span', 'aiw-item-sub', 'MAX'));
      }
      aaList.append(item);
    }

    // Цели для дронов и ракет.
    const prevTarget = targetSelect.value;
    targetSelect.textContent = '';
    for (const r of rivals) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `${r.name}${r.isBot ? ' (бот)' : ''}`;
      targetSelect.append(opt);
    }
    if (prevTarget && rivals.some((r) => r.id === prevTarget)) targetSelect.value = prevTarget;
  }

  function refresh() {
    if (!snapshot) return;
    const aiWar = snapshot.aiWar;
    const self = aiWar?.self;
    const rivals = Object.values(aiWar?.rivals || {});
    const cash = Number(snapshot.self?.cash) || 0;
    const isWinner = snapshot.status === 'finished' && snapshot.winnerId && snapshot.self && snapshot.winnerId === snapshot.self.id;
    const showEra2 = Boolean(isWinner && !snapshot.era2 && !aiWar?.era2);
    era2.classList.toggle('is-open', showEra2);
    banner.style.display = aiWar?.era2 ? '' : 'none';
    unlockedNow = Boolean(self && self.unlocked);
    applyVisibility();

    if (!self || !self.unlocked) {
      content.style.display = 'none';
      hint.style.display = '';
      const era = Number(snapshot.self?.era) || 0;
      hint.textContent =
        era >= 4
          ? 'Территория ИИ открыта! Построй первый ИИ-сервер — кнопка появится через мгновение.'
          : 'Территория ИИ откроется в Плазменной эре (5-я эпоха). Исследуй её, чтобы строить ИИ-серверы, ПВО, дронов и ракеты.';
      return;
    }
    hint.style.display = 'none';
    content.style.display = 'flex';

    const nextSig = JSON.stringify({
      s: (self.servers || []).map((s) => [s.id, s.stage, s.status, s.targetStage]),
      a: (self.aa || []).map((a) => [a.id, a.level]),
      d: self.droneLevel,
      sp: self.aaSpeed,
      r: rivals.map((r) => r.id),
    });
    if (nextSig !== sig) {
      sig = nextSig;
      buildLists(self, rivals);
    }

    statIncomeB.textContent = `+${fmtMoney(self.aiIncomePerSec || 0)}/с`;
    statPowerB.textContent = `${fmtKw(self.aiPoweredKw || 0)} / ${fmtKw(self.aiDemandKw || 0)}`;
    statPowerB.style.color = (self.aiDemandKw || 0) > 0 && (self.aiPoweredKw || 0) + 0.01 < (self.aiDemandKw || 0) ? '#ff9f43' : '#fff';
    statMultB.textContent = `×${(self.cityMultiplier ?? 1).toFixed(2)}`;
    statMultB.style.color = (self.cityMultiplier ?? 1) < 0.99 ? '#ff9f43' : '#fff';
    statEraB.textContent = aiWar?.era2 ? 'Эпоха 2' : 'Эпоха 1';
    statEraS.textContent = `цель ${fmtMoney(aiWar?.goal || snapshot.goal || 0)}`;

    // Таймеры серверов.
    for (const s of self.servers || []) {
      const node = serversList.querySelector(`[data-timer-for="ai:${s.id}"]`);
      if (!node) continue;
      const stage = s.status === 'ready' ? s.stage : s.targetStage || s.stage || 1;
      const def = AI_STAGES[Math.max(0, Math.min(AI_STAGES.length - 1, stage - 1))];
      if (s.status === 'ready') {
        node.textContent = `${fmtKw(def.demandKw)} · ${fmtMoney(def.tariff)}/кВт·с · ${def.desc}`;
      } else {
        node.textContent = `${s.status === 'building' ? 'Строится' : 'Улучшается'} · ${fmtTime(s.timer)}`;
      }
    }

    // Кнопки и доступность.
    buildAiBtn.disabled = (self.servers || []).length >= 4 || cash < AI_STAGES[0].cost;
    buildAaBtn.disabled = (self.aa || []).length >= 4 || cash < AA_LEVELS[0].cost;
    for (const b of content.querySelectorAll('[data-need-cash]')) {
      b.disabled = cash < Number(b.dataset.needCash);
    }
    for (const b of aaSpeedRow.querySelectorAll('[data-act="set_aa_speed"]')) {
      b.classList.toggle('aiw-btn--on', Number(b.dataset.speed) === (self.aaSpeed || 1));
    }

    const lv = Number(self.droneLevel) || 0;
    if (lv < 1) {
      droneInfo.textContent = `Дроны не прокачаны. Первый уровень: ${DRONE_LEVELS[0].name} — ${fmtMoney(DRONE_LEVELS[0].cost)}.`;
      droneUpBtn.textContent = `Купить ${fmtMoney(DRONE_LEVELS[0].cost)}`;
      droneUpBtn.disabled = cash < DRONE_LEVELS[0].cost;
      launchDroneBtn.disabled = true;
    } else {
      const def = DRONE_LEVELS[Math.min(DRONE_LEVELS.length - 1, lv - 1)];
      droneInfo.textContent = `${def.name} · ур. ${lv} · HP ${def.hp} · урон ${(def.damage * 100).toFixed(1)}%/с · запуск ${fmtMoney(Math.round(def.cost * 0.15))}`;
      if (lv < DRONE_LEVELS.length) {
        const next = DRONE_LEVELS[lv];
        droneUpBtn.textContent = `→ ур. ${lv + 1} ${fmtMoney(next.cost)}`;
        droneUpBtn.disabled = cash < next.cost;
      } else {
        droneUpBtn.textContent = 'MAX';
        droneUpBtn.disabled = true;
      }
      launchDroneBtn.disabled = !rivals.length || cash < Math.round(def.cost * 0.15);
    }

    const maxStage = Math.max(0, ...(self.servers || []).filter((s) => s.status === 'ready').map((s) => s.stage || 0));
    launchBallisticBtn.disabled = !rivals.length || maxStage < MISSILE_TYPES.ballistic.minStage || cash < MISSILE_TYPES.ballistic.cost;
    launchOreshnikBtn.disabled = !rivals.length || maxStage < MISSILE_TYPES.oreshnik.minStage || cash < MISSILE_TYPES.oreshnik.cost;
    launchBallisticBtn.title = maxStage < MISSILE_TYPES.ballistic.minStage ? 'Нужен ИИ-сервер стадии 2 (Нейросеть)' : MISSILE_TYPES.ballistic.desc;
    launchOreshnikBtn.title = maxStage < MISSILE_TYPES.oreshnik.minStage ? 'Нужен ИИ-сервер стадии 4 (Сингулярность)' : MISSILE_TYPES.oreshnik.desc;

    // Сводка последних событий.
    logBox.textContent = '';
    const feed = (snapshot.feed || []).filter((f) => f && (f.kind === 'war' || f.kind === 'ai' || f.kind === 'era2')).slice(-3).reverse();
    for (const f of feed) {
      logBox.append(el('div', 'aiw-log-line', f.text || ''));
    }
    if (!feed.length) logBox.append(el('div', 'aiw-log-line', 'Пока тихо. Построй ИИ-сервер и запусти дрона.'));
  }

  function update(nextSnapshot) {
    snapshot = nextSnapshot;
    refresh();
  }

  function dispose() {
    root.remove();
    reopen.remove();
    era2.remove();
  }

  return { root, era2, update, dispose };
}

export default createAiWarUi;
