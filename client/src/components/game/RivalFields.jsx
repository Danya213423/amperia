/**
 * «Поля соперников» — компактные мини-карты владений всех противников.
 * Данные приходят в снапшоте: snapshot.empires[id] = { buildings, wires, exits }.
 * Ничего не запрашивает у сети; обновляется вместе с HUD (5–10 раз в секунду).
 */
import { useMemo, useState } from 'react';
import { BUILDINGS, CITIES, ERAS } from '@shared/config.js';
import { WATER_TILES } from '@shared/map.js';
import Icon from '../ui/Icon.jsx';
import { formatKw, formatRate } from '../../lib/format.js';
import '../../styles/game-rivals.css';

const STORAGE_KEY = 'amperia_rivals_open_v1';
const CELL = 4;
const VIEW_W = 28 * CELL; // 112
const VIEW_H = 18 * CELL; // 72
const SAFE_COLOR = /^#[0-9a-fA-F]{6}$/;

function readOpen() {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    /* приватный режим */
  }
  return true;
}

function safeColor(color) {
  return typeof color === 'string' && SAFE_COLOR.test(color) ? color : '#FFC43D';
}

const ERA_SHORT = {
  battery: 'Аккум.',
  steam: 'Пар',
  hydro: 'Гидро',
  nuclear: 'Атом',
  plasma: 'Плазма',
};

/** «Геннадий Вольтов» → «Геннадий В.», «Игрок 980» → «Игрок 980». */
function shortRivalName(name) {
  const text = String(name || '').trim();
  if (!text) return 'Соперник';
  const parts = text.split(/\s+/);
  if (parts.length > 1 && /^[A-Za-zА-Яа-яЁё]/.test(parts[1])) {
    return `${parts[0]} ${parts[1][0].toUpperCase()}.`;
  }
  return text;
}

function tileCenter(x, y) {
  return [(x + 0.5) * CELL, (y + 0.5) * CELL];
}

const MAJOR_TYPES = new Set(['transformer', 'battery']);

function RivalMap({ rival, empire, index }) {
  const color = safeColor(rival.color);
  const buildings = Array.isArray(empire?.buildings) ? empire.buildings : [];
  const wires = Array.isArray(empire?.wires) ? empire.wires : [];
  const exits = Array.isArray(empire?.exits) ? empire.exits : [];
  const unlockedCities = useMemo(() => new Set(exits.map((e) => e.id)), [exits]);
  const patternId = `rv-grid-${index}`;

  // Крупные объекты рисуем первыми, чтобы станции были поверх кабелей и подложек.
  const orderedBuildings = useMemo(() => {
    const weight = (b) => {
      const cat = BUILDINGS[b.type]?.category || 'grid';
      if (cat === 'generator') return 2;
      if (cat === 'storage') return 0;
      return 1;
    };
    return buildings.slice().sort((a, b) => weight(a) - weight(b));
  }, [buildings]);

  return (
    <svg
      className="rv-map"
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      role="img"
      aria-label={`Карта поля: ${rival.name}, ${rival.company || 'соперник'}`}
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <pattern id={patternId} width={CELL} height={CELL} patternUnits="userSpaceOnUse">
          <path d={`M ${CELL} 0 L 0 0 0 ${CELL}`} className="rv-map__gridline" fill="none" />
        </pattern>
      </defs>

      <rect width={VIEW_W} height={VIEW_H} rx="2.5" className="rv-map__bg" />
      <rect width={VIEW_W} height={VIEW_H} rx="2.5" fill={`url(#${patternId})`} />

      {/* Река */}
      <g className="rv-map__water">
        {WATER_TILES.map((t) => (
          <rect key={`${t.x},${t.y}`} x={t.x * CELL} y={t.y * CELL} width={CELL} height={CELL} />
        ))}
      </g>

      {/* Кабели: L-трасса, как в игре (сначала горизонталь, затем вертикаль) */}
      <g className="rv-map__wires">
        {wires.map((w, i) => {
          const [x1, y1] = tileCenter(w.x1, w.y1);
          const [x2, y2] = tileCenter(w.x2, w.y2);
          const d = `M ${x1} ${y1} H ${x2} V ${y2}`;
          return (
            <path
              key={`w-${i}`}
              d={d}
              stroke={color}
              strokeWidth={0.55 + Math.min(7, w.level || 1) * 0.11}
              strokeOpacity={0.72}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
              className={w.status === 'upgrading' ? 'rv-map__wire rv-map__wire--upgrading' : 'rv-map__wire'}
            />
          );
        })}
      </g>

      {/* Выходы в города: все четыре точки, купленные — яркие */}
      <g className="rv-map__cities">
        {CITIES.map((city) => {
          const [cx, cy] = tileCenter(city.x, city.y);
          const open = unlockedCities.has(city.id);
          const size = open ? 2.7 : 1.8;
          return (
            <g key={city.id} opacity={open ? 1 : 0.32}>
              <rect
                x={cx - size}
                y={cy - size}
                width={size * 2}
                height={size * 2}
                rx="0.7"
                transform={`rotate(45 ${cx} ${cy})`}
                fill={open ? city.accent : 'none'}
                stroke={open ? '#fff7e6' : '#9aa7ab'}
                strokeWidth={open ? 0.55 : 0.45}
                strokeOpacity={open ? 0.85 : 0.8}
              >
                <title>{`${city.name}${open ? '' : ' — ещё не куплен'}`}</title>
              </rect>
            </g>
          );
        })}
      </g>

      {/* Здания соперника */}
      <g className="rv-map__buildings">
        {orderedBuildings.map((b, i) => {
          const def = BUILDINGS[b.type];
          if (!def) return null;
          const [cx, cy] = tileCenter(b.x, b.y);
          const cat = def.category;
          const building = b.status === 'building' || (b.level || 0) < 1;
          const size = cat === 'generator' ? 3.0 : MAJOR_TYPES.has(b.type) ? 2.1 : 2.4;
          const fill = cat === 'generator' ? color : cat === 'storage' ? '#57d3e0' : '#e8dfc8';
          return (
            <rect
              key={`b-${i}-${b.type}-${b.x}-${b.y}`}
              x={cx - size / 2}
              y={cy - size / 2}
              width={size}
              height={size}
              rx={cat === 'generator' ? 0.8 : 0.4}
              fill={fill}
              fillOpacity={building ? 0.28 : cat === 'generator' ? 0.95 : 0.78}
              stroke={building ? color : cat === 'generator' ? '#fff3cf' : '#0b1114'}
              strokeWidth={building ? 0.55 : 0.35}
              strokeDasharray={building ? '1 0.7' : undefined}
              strokeOpacity={building ? 0.9 : 0.55}
            >
              <title>{`${def.name} · ${building ? 'строится' : `${b.level} ур.`} (${b.x + 1}; ${b.y + 1})`}</title>
            </rect>
          );
        })}
      </g>
    </svg>
  );
}

export default function RivalFields({ snapshot, className = '' }) {
  const [open, setOpen] = useState(readOpen);
  const selfId = snapshot?.self?.id;
  const standings = Array.isArray(snapshot?.standings) ? snapshot.standings : [];
  const empires = snapshot?.empires && typeof snapshot.empires === 'object' ? snapshot.empires : {};

  const rivals = standings.filter((p) => p && p.id && p.id !== selfId && !p.abandoned);
  if (rivals.length === 0) return null;

  const toggle = () => {
    setOpen((prev) => {
      const next = !prev;
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const cols = rivals.length >= 3 ? 3 : 2;

  return (
    <section className={`rv-panel${open ? '' : ' rv-panel--collapsed'} ${className}`.trim()} aria-label="Поля соперников">
      <button
        type="button"
        className="rv-head"
        onClick={toggle}
        aria-expanded={open}
        title={open ? 'Свернуть мини-карты соперников' : 'Показать мини-карты соперников'}
      >
        <span className="rv-head__icon" aria-hidden="true">
          <Icon name="users" size={14} strokeWidth={2.1} />
        </span>
        <span className="rv-head__title">Поля соперников</span>
        <span className="rv-head__count">{rivals.length}</span>
        <span className={`rv-head__chev${open ? ' is-open' : ''}`} aria-hidden="true">
          <Icon name="chevronDown" size={14} strokeWidth={2.2} />
        </span>
      </button>

      {open ? (
        <div className="rv-grid" data-count={rivals.length} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {rivals.map((rival, index) => {
            const empire = empires[rival.id] || null;
            const era = ERAS[Math.max(0, Math.min(ERAS.length - 1, Math.floor(Number(rival.era) || 0)))];
            const eraLabel = ERA_SHORT[era.key] || era.shortName;
            const generated = Number(rival.potentialKw) || 0;
            const sold = Number(rival.deliveredKw) || 0;
            const ratio = generated > 0 ? Math.max(0, Math.min(1, sold / generated)) : 0;
            return (
              <article
                key={rival.id}
                className="rv-card"
                style={{ '--rv-color': safeColor(rival.color) }}
                aria-label={`${rival.name}, ${rival.company || 'соперник'}: ${era.name}, доход ${formatRate(rival.incomePerSec)}, выработано ${formatKw(generated)}, продано ${formatKw(sold)}`}
                title={`${rival.name} · ${rival.company || 'соперник'}\n${era.name} · доход ${formatRate(rival.incomePerSec)}\nВыработано ${formatKw(generated)} · продано ${formatKw(sold)}`}
              >
                <RivalMap rival={rival} empire={empire} index={index} />
                <div className="rv-card__top">
                  <span className="rv-card__dot" aria-hidden="true" />
                  <span className="rv-card__name">{shortRivalName(rival.name)}</span>
                </div>
                <div className="rv-card__meta">
                  <span className="rv-card__era">{eraLabel}</span>
                  <span className="rv-card__rate num">{formatRate(rival.incomePerSec)}</span>
                </div>
                <div
                  className="rv-card__energy"
                  title={`Выработано ${formatKw(generated)} · продано ${formatKw(sold)}`}
                >
                  <span className="rv-card__energy-fill" style={{ width: `${(ratio * 100).toFixed(1)}%` }} />
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
