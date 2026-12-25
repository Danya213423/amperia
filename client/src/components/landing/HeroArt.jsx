import { formatMultiplier, formatRate } from '@/lib/format.js';
import Icon from '@/components/ui/Icon.jsx';

/**
 * Авторская иллюстрация героя: изометрический остров-энергосистема.
 * Вся графика — рукописный SVG + HTML-карточки показателей (без внешних картинок).
 * Геометрия: гексагональная плита в изометрии, плазменный кристалл над пьедесталом,
 * градирни, атомный город, плотина с рекой, накопители, опора ЛЭП и кабели с импульсами.
 */

const HEX_TOP = '393,173 592,288 519,445 247,487 48,372 121,215';
const HEX_SIDE_1 = '48,372 247,487 247,517 48,402';
const HEX_SIDE_2 = '247,487 519,445 519,475 247,517';
const HEX_SIDE_3 = '519,445 592,288 592,318 519,475';

const GRID_A = [0, 40, 80, 120, 160, 200, 240, 280, 320, 360];
const GRID_B = [280, 320, 360, 400, 440, 480, 520, 560, 600, 640, 680, 720];

function hexPoints(cx, cy, rx, ry) {
  return `${cx - rx},${cy} ${cx - rx / 2},${cy - ry} ${cx + rx / 2},${cy - ry} ${cx + rx},${cy} ${cx + rx / 2},${cy + ry} ${cx - rx / 2},${cy + ry}`;
}

const PEDESTAL_TOP = hexPoints(320, 338, 78, 36);
const PEDESTAL_HULL =
  '242,338 281,374 359,374 398,338 398,364 359,400 281,400 242,364';
const CRYSTAL = '320,172 375.4,204 375.4,268 320,300 264.6,268 264.6,204';
const CRYSTAL_RING = '320,158 387.5,197 387.5,275 320,314 252.5,275 252.5,197';
const CRYSTAL_INNER = '320,186 361,210 361,262 320,286 279,262 279,210';

/* ── Здания города (задний план справа) ─────────────────────────────── */
const CITY = [
  { x: 402, baseY: 330, w: 18, h: 36, dx: 6, dy: 4, floors: 3, cols: 2, seed: 2, tone: 'a' },
  { x: 430, baseY: 318, w: 22, h: 62, dx: 7, dy: 5, floors: 6, cols: 2, seed: 1, tone: 'b' },
  { x: 457, baseY: 308, w: 21, h: 94, dx: 8, dy: 6, floors: 9, cols: 2, seed: 4, tone: 'a', spire: true },
  { x: 483, baseY: 320, w: 22, h: 52, dx: 7, dy: 5, floors: 5, cols: 2, seed: 3, tone: 'b' },
  { x: 509, baseY: 312, w: 22, h: 70, dx: 7, dy: 5, floors: 6, cols: 2, seed: 5, tone: 'a' },
];

function CityBlock({ x, baseY, w, h, dx, dy, floors, cols, seed, tone, spire }) {
  const y0 = baseY - h;
  const winW = 4.4;
  const winH = 4.6;
  const gapX = 5;
  const gapY = Math.max(7, (h - 14) / floors);
  const totalW = cols * winW + (cols - 1) * gapX;
  const padX = (w - totalW) / 2;
  const windows = [];

  for (let r = 0; r < floors; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const lit = (r * 3 + c * 5 + seed) % 4 !== 0;
      const cyan = (r * 2 + c + seed) % 9 === 0;
      windows.push(
        <rect
          key={`${r}-${c}`}
          x={x + padX + c * (winW + gapX)}
          y={y0 + 9 + r * gapY}
          width={winW}
          height={Math.min(winH, gapY - 3.5)}
          rx="1"
          fill={lit ? (cyan ? '#7FE3EC' : '#FFC43D') : '#2A4750'}
          opacity={lit ? 0.9 : 0.55}
        />,
      );
    }
  }

  return (
    <g>
      {/* боковая грань */}
      <polygon
        points={`${x + w},${y0} ${x + w + dx},${y0 - dy} ${x + w + dx},${baseY - dy} ${x + w},${baseY}`}
        fill="#0B1A1F"
      />
      {/* фасад */}
      <rect x={x} y={y0} width={w} height={h} fill={`url(#ha-bldg-${tone})`} />
      {/* крыша */}
      <polygon
        points={`${x},${y0} ${x + dx},${y0 - dy} ${x + w + dx},${y0 - dy} ${x + w},${y0}`}
        fill="#3B5C65"
      />
      <line x1={x + 0.6} y1={y0 + 1} x2={x + 0.6} y2={baseY} stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
      {windows}
      {spire && (
        <g>
          <line x1={x + w / 2} y1={y0 + 2} x2={x + w / 2} y2={y0 - 42} stroke="#8FE6EF" strokeWidth="1.6" strokeLinecap="round" />
          <circle className="ha-beacon" cx={x + w / 2} cy={y0 - 44} r="10" fill="#57D3E0" opacity="0.16" />
          <circle className="ha-beacon" cx={x + w / 2} cy={y0 - 44} r="3" fill="#8FE6EF" />
        </g>
      )}
    </g>
  );
}

/* ── Градирня ────────────────────────────────────────────────────────── */
function CoolingTower({ cx, baseY, h, rx, baseRx, id }) {
  const top = baseY - h;
  const neckY = baseY - h * 0.42;
  const body = `M ${cx - rx} ${top} Q ${cx - rx + 4} ${neckY} ${cx - baseRx} ${baseY} L ${cx + baseRx} ${baseY} Q ${cx + rx - 4} ${neckY} ${cx + rx} ${top} Z`;

  return (
    <g>
      <ellipse cx={cx} cy={baseY + 4} rx={baseRx + 10} ry="11" fill="url(#ha-shadow)" />
      <path d={body} fill="url(#ha-tower)" />
      {/* рёбра жёсткости */}
      <path
        d={`M ${cx - rx * 0.55} ${top + 6} Q ${cx - rx * 0.4} ${neckY} ${cx - baseRx * 0.62} ${baseY - 2}`}
        fill="none"
        stroke="rgba(0,0,0,0.28)"
        strokeWidth="1.4"
      />
      <path
        d={`M ${cx + rx * 0.5} ${top + 6} Q ${cx + rx * 0.36} ${neckY} ${cx + baseRx * 0.55} ${baseY - 2}`}
        fill="none"
        stroke="rgba(255,255,255,0.08)"
        strokeWidth="1.2"
      />
      {/* тёплый контровой свет со стороны реактора */}
      <path
        d={`M ${cx + rx} ${top} Q ${cx + rx - 4} ${neckY} ${cx + baseRx} ${baseY}`}
        fill="none"
        stroke="#FFC43D"
        strokeOpacity="0.6"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* устье */}
      <ellipse cx={cx} cy={top} rx={rx} ry={rx * 0.3} fill="#0B181C" stroke="#FFC43D" strokeOpacity="0.55" strokeWidth="1.3" />
      <ellipse cx={cx} cy={top + 1} rx={rx * 0.62} ry={rx * 0.18} fill="#FFC43D" opacity="0.3" />
      {/* пар */}
      <g className="ha-steam ha-steam--a" fill="url(#ha-steam-grad)">
        <circle cx={cx - 4} cy={top - 8} r="13" />
        <circle cx={cx + 9} cy={top - 20} r="11" />
        <circle cx={cx - 11} cy={top - 26} r="9" />
      </g>
      <g className="ha-steam ha-steam--b" fill="url(#ha-steam-grad)">
        <circle cx={cx + 3} cy={top - 6} r="11" />
        <circle cx={cx - 8} cy={top - 17} r="10" />
        <circle cx={cx + 10} cy={top - 27} r="8" />
      </g>
    </g>
  );
}

/* ── Накопитель (аккумулятор) ────────────────────────────────────────── */
function BatteryCell({ cx, baseY }) {
  return (
    <g>
      <rect x={cx - 6.5} y={baseY - 52} width="13" height="8" rx="2.8" fill="#44636B" />
      <rect x={cx - 2.8} y={baseY - 56} width="5.6" height="5" rx="1.4" fill="#FFC43D" />
      <rect x={cx - 11} y={baseY - 45} width="22" height="43" rx="6.5" fill="url(#ha-cell)" stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
      <rect className="ha-bar ha-bar--1" x={cx - 6.5} y={baseY - 37} width="13" height="6" rx="2" fill="url(#ha-charge)" />
      <rect className="ha-bar ha-bar--2" x={cx - 6.5} y={baseY - 28} width="13" height="6" rx="2" fill="url(#ha-charge)" />
      <rect className="ha-bar ha-bar--3" x={cx - 6.5} y={baseY - 19} width="13" height="6" rx="2" fill="url(#ha-charge)" />
      <line x1={cx - 7} y1={baseY - 41} x2={cx - 7} y2={baseY - 6} stroke="rgba(255,255,255,0.22)" strokeWidth="1.4" strokeLinecap="round" />
    </g>
  );
}

/* ── Опора ЛЭП ───────────────────────────────────────────────────────── */
function Pylon() {
  return (
    <g strokeLinecap="round">
      <ellipse cx="506" cy="422" rx="26" ry="7" fill="url(#ha-shadow)" />
      {/* ноги */}
      <path d="M 494 420 L 505 346 M 518 420 L 507 346" stroke="#8FA0A6" strokeWidth="1.5" fill="none" />
      {/* раскосы */}
      <path
        d="M 496.4 404 H 515.6 M 499.2 386 H 512.8 M 501.7 368 H 510.3 M 496.4 404 L 512.8 386 M 515.6 404 L 499.2 386 M 499.2 386 L 510.3 368 M 512.8 386 L 501.7 368"
        stroke="#6F858B"
        strokeWidth="1.1"
        fill="none"
      />
      {/* траверсы */}
      <path d="M 488 364 H 524 M 493 350 H 519" stroke="#B7C3C6" strokeWidth="1.5" fill="none" />
      <path d="M 489 364 v 5 M 523 364 v 5 M 494 350 v 4 M 518 350 v 4" stroke="#FFC43D" strokeOpacity="0.75" strokeWidth="1.3" fill="none" />
      {/* вершина под напряжением */}
      <circle cx="506" cy="344" r="10" fill="#FFC43D" opacity="0.2" />
      <circle cx="506" cy="344" r="3" fill="#FFE08A" />
    </g>
  );
}

/* ── Кабели с бегущими импульсами ────────────────────────────────────── */
const CABLES = [
  'M 396 362 C 412 392, 408 420, 434 432',
  'M 466 434 C 482 432, 496 428, 504 421',
  'M 506 346 C 512 300, 506 246, 470 202',
  'M 252 372 C 238 392, 222 402, 201 398',
];

function Cable({ d, delay = 0 }) {
  return (
    <g>
      <path d={d} fill="none" stroke="#FFB020" strokeOpacity="0.14" strokeWidth="6" strokeLinecap="round" />
      <path d={d} fill="none" stroke="#FFC43D" strokeOpacity="0.4" strokeWidth="1.7" strokeLinecap="round" />
      <path
        d={d}
        fill="none"
        stroke="#FFE9B0"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray="3 25"
        className="ha-flow"
        style={{ animationDelay: `${delay}s` }}
      />
    </g>
  );
}

function Arc({ d, delay = 0 }) {
  return (
    <g className="ha-arc" style={{ animationDelay: `${delay}s` }}>
      <path d={d} fill="none" stroke="#FFC43D" strokeOpacity="0.32" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke="#FFEFC2" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

export default function HeroArt() {
  const income = formatRate(12400);
  const peak = formatMultiplier(1.5);

  return (
    <div
      className="hero-art"
      role="img"
      aria-label="Изометрическая энергосистема АМПЕРИИ: плазменный реактор в центре гексагонального острова, градирни, плотина с рекой, город, накопители и линии электропередачи"
    >
      <div className="hero-art__aura" aria-hidden="true" />

      <svg
        className="hero-art__svg"
        viewBox="0 0 640 620"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <clipPath id="ha-top-clip">
            <polygon points={HEX_TOP} />
          </clipPath>

          <radialGradient id="ha-halo" cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="#FFC43D" stopOpacity="0.5" />
            <stop offset="0.45" stopColor="#FF9F2E" stopOpacity="0.16" />
            <stop offset="1" stopColor="#FFC43D" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="ha-halo-cyan" cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="#57D3E0" stopOpacity="0.3" />
            <stop offset="1" stopColor="#57D3E0" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="ha-shadow" cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="#020506" stopOpacity="0.72" />
            <stop offset="0.6" stopColor="#020506" stopOpacity="0.34" />
            <stop offset="1" stopColor="#020506" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="ha-steam-grad" cx="50%" cy="55%" r="50%">
            <stop offset="0" stopColor="#F4F0E6" stopOpacity="0.34" />
            <stop offset="0.55" stopColor="#F4F0E6" stopOpacity="0.12" />
            <stop offset="1" stopColor="#F4F0E6" stopOpacity="0" />
          </radialGradient>

          <linearGradient id="ha-top" x1="0.08" y1="0" x2="0.9" y2="1">
            <stop offset="0" stopColor="#20414A" />
            <stop offset="0.48" stopColor="#132B32" />
            <stop offset="1" stopColor="#0A191E" />
          </linearGradient>
          <linearGradient id="ha-side-1" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#102830" />
            <stop offset="1" stopColor="#081418" />
          </linearGradient>
          <linearGradient id="ha-side-2" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0B1D23" />
            <stop offset="1" stopColor="#050E11" />
          </linearGradient>
          <linearGradient id="ha-side-3" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#09181D" />
            <stop offset="1" stopColor="#040B0D" />
          </linearGradient>
          <linearGradient id="ha-rim" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#57D3E0" stopOpacity="0.15" />
            <stop offset="0.42" stopColor="#FFC43D" stopOpacity="0.9" />
            <stop offset="0.78" stopColor="#FFC43D" stopOpacity="0.6" />
            <stop offset="1" stopColor="#FFC43D" stopOpacity="0.12" />
          </linearGradient>

          <linearGradient id="ha-crystal" x1="0.15" y1="0.05" x2="0.85" y2="0.95">
            <stop offset="0" stopColor="#FFF6D6" />
            <stop offset="0.34" stopColor="#FFD76A" />
            <stop offset="0.7" stopColor="#FFAE22" />
            <stop offset="1" stopColor="#EE7610" />
          </linearGradient>
          <linearGradient id="ha-beam" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFD76A" stopOpacity="0.55" />
            <stop offset="1" stopColor="#FFC43D" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="ha-ped-side" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#1B343C" />
            <stop offset="0.55" stopColor="#0E2026" />
            <stop offset="1" stopColor="#071216" />
          </linearGradient>

          <linearGradient id="ha-tower" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#15272C" />
            <stop offset="0.3" stopColor="#28434B" />
            <stop offset="0.66" stopColor="#46606A" />
            <stop offset="0.88" stopColor="#A97B37" />
            <stop offset="1" stopColor="#FFC43D" />
          </linearGradient>

          <linearGradient id="ha-bldg-a" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2E4B54" />
            <stop offset="1" stopColor="#12262C" />
          </linearGradient>
          <linearGradient id="ha-bldg-b" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3A4F57" />
            <stop offset="1" stopColor="#182B31" />
          </linearGradient>

          <linearGradient id="ha-water" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#1F93A9" />
            <stop offset="0.5" stopColor="#7FE3EC" />
            <stop offset="1" stopColor="#2FAFC4" />
          </linearGradient>
          <linearGradient id="ha-dam" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3E5F68" />
            <stop offset="1" stopColor="#15292F" />
          </linearGradient>

          <linearGradient id="ha-cell" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#20383F" />
            <stop offset="0.55" stopColor="#3B5C65" />
            <stop offset="1" stopColor="#1A2E34" />
          </linearGradient>
          <linearGradient id="ha-charge" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#FFAD1F" />
            <stop offset="0.6" stopColor="#FFD76A" />
            <stop offset="1" stopColor="#FFF2C8" />
          </linearGradient>
        </defs>

        {/* ── Атмосфера за островом ─────────────────────────────────── */}
        <ellipse cx="320" cy="432" rx="304" ry="150" fill="url(#ha-halo-cyan)" opacity="0.55" />
        <circle cx="320" cy="236" r="236" fill="url(#ha-halo)" opacity="0.85" />
        <circle cx="320" cy="300" r="268" fill="none" stroke="rgba(255,196,61,0.12)" strokeWidth="1" strokeDasharray="2 12" />
        <circle cx="320" cy="300" r="244" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />

        {/* ── Плита острова ─────────────────────────────────────────── */}
        <ellipse cx="320" cy="508" rx="262" ry="44" fill="url(#ha-shadow)" />
        <polygon points={HEX_SIDE_1} fill="url(#ha-side-1)" />
        <polygon points={HEX_SIDE_2} fill="url(#ha-side-2)" />
        <polygon points={HEX_SIDE_3} fill="url(#ha-side-3)" />
        <line x1="247" y1="487" x2="247" y2="517" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
        <line x1="519" y1="445" x2="519" y2="475" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
        {/* светящиеся технические прорези на торце */}
        <path d="M 330 489.5 L 362 484.6" stroke="#FFC43D" strokeOpacity="0.5" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M 380 481.7 L 398 478.9" stroke="#FFC43D" strokeOpacity="0.32" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M 430 474 L 446 471.5" stroke="#57D3E0" strokeOpacity="0.55" strokeWidth="2.4" strokeLinecap="round" />

        <polygon points={HEX_TOP} fill="url(#ha-top)" />
        <g clipPath="url(#ha-top-clip)">
          {/* изометрическая сетка */}
          <g stroke="rgba(255,255,255,0.055)" strokeWidth="1">
            {GRID_A.map((c) => (
              <line key={`a${c}`} x1="0" y1={c} x2="640" y2={c + 320} />
            ))}
            {GRID_B.map((c) => (
              <line key={`b${c}`} x1="0" y1={c} x2="640" y2={c - 320} />
            ))}
          </g>
          {/* тёплый отсвет реактора на земле */}
          <ellipse cx="320" cy="352" rx="188" ry="86" fill="url(#ha-halo)" opacity="0.9" />
          {/* река и водоём ГЭС */}
          <ellipse cx="128" cy="391" rx="48" ry="15" transform="rotate(13 128 391)" fill="url(#ha-water)" opacity="0.82" />
          <ellipse cx="122" cy="388" rx="28" ry="6" transform="rotate(13 122 388)" fill="#C9F7FB" opacity="0.22" />
          <path
            d="M 186 404 C 220 420, 258 434, 302 440 L 308 452 C 260 448, 218 434, 184 418 Z"
            fill="url(#ha-water)"
            opacity="0.82"
          />
          <path d="M 96 388 C 110 380, 136 382, 152 392" fill="none" stroke="#C9F7FB" strokeOpacity="0.55" strokeWidth="1.6" strokeLinecap="round" />
          <path
            d="M 208 422 C 228 431, 248 437, 276 441"
            fill="none"
            stroke="#E6FCFF"
            strokeOpacity="0.6"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeDasharray="7 6"
            className="ha-wave"
          />
        </g>
        {/* кромка плиты */}
        <polyline points="48,372 247,487 519,445 592,288" fill="none" stroke="url(#ha-rim)" strokeWidth="1.8" strokeLinejoin="round" />
        <polyline points={HEX_TOP} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1" strokeLinejoin="round" />

        {/* ── Задний план: город ────────────────────────────────────── */}
        <ellipse cx="478" cy="340" rx="104" ry="30" fill="url(#ha-shadow)" />
        {CITY.map((b) => (
          <CityBlock key={b.x} {...b} />
        ))}

        {/* ── Градирни ──────────────────────────────────────────────── */}
        <CoolingTower cx={180} baseY={308} h={108} rx={24} baseRx={34} />
        <CoolingTower cx={236} baseY={334} h={84} rx={20} baseRx={29} />

        {/* ── Плотина ───────────────────────────────────────────────── */}
        <g>
          <ellipse cx="188" cy="420" rx="36" ry="11" fill="url(#ha-shadow)" />
          <polygon points="170,388 200,388 209,380 179,380" fill="#3D6069" />
          <polygon points="200,388 209,380 209,408 200,416" fill="#0F2329" />
          <rect x="170" y="388" width="30" height="28" rx="2" fill="url(#ha-dam)" />
          <rect x="174" y="394" width="9" height="16" rx="2" fill="#57D3E0" />
          <rect x="177" y="394" width="3" height="16" fill="#C9F7FB" opacity="0.55" />
          <rect x="187" y="394" width="9" height="16" rx="2" fill="#FFC43D" />
          <rect x="190" y="394" width="3" height="16" fill="#FFF2C8" opacity="0.6" />
          <circle cx="200" cy="404" r="12" fill="#57D3E0" opacity="0.16" />
          <line x1="170" y1="388.5" x2="200" y2="388.5" stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
        </g>

        {/* ── Накопители ────────────────────────────────────────────── */}
        <g>
          <ellipse cx="434" cy="444" rx="66" ry="20" fill="url(#ha-shadow)" />
          <ellipse cx="434" cy="438" rx="52" ry="16" fill="url(#ha-halo)" opacity="0.85" />
          <BatteryCell cx={412} baseY={436} />
          <BatteryCell cx={434} baseY={438} />
          <BatteryCell cx={456} baseY={436} />
        </g>

        {/* ── Опора ЛЭП ─────────────────────────────────────────────── */}
        <Pylon />

        {/* ── Кабели ────────────────────────────────────────────────── */}
        <g>
          {CABLES.map((d, i) => (
            <Cable key={d} d={d} delay={-i * 0.55} />
          ))}
          <circle cx="504" cy="421" r="2.6" fill="#FFE08A" />
          <circle cx="470" cy="202" r="2.6" fill="#FFE08A" />
        </g>

        {/* ── Пьедестал реактора ────────────────────────────────────── */}
        <g>
          <ellipse cx="320" cy="404" rx="106" ry="42" fill="url(#ha-shadow)" />
          <polygon points={PEDESTAL_HULL} fill="url(#ha-ped-side)" />
          <polygon points={PEDESTAL_TOP} fill="#1B363F" stroke="rgba(255,196,61,0.6)" strokeWidth="1.5" />
          <polygon points={hexPoints(320, 338, 58, 26)} fill="none" stroke="rgba(255,196,61,0.28)" strokeWidth="1" />
          <ellipse cx="320" cy="338" rx="44" ry="18" fill="url(#ha-halo)" />
          <ellipse className="ha-pulse" cx="320" cy="338" rx="38" ry="15" fill="none" stroke="#FFC43D" strokeWidth="1.8" opacity="0.9" />
          <path d="M 262 344 L 286 382 M 378 344 L 354 382" stroke="rgba(255,196,61,0.35)" strokeWidth="1.4" strokeLinecap="round" />
          {/* луч, удерживающий кристалл */}
          <polygon points="303,300 337,300 362,334 278,334" fill="url(#ha-beam)" />
        </g>

        {/* ── Плазменный кристалл ───────────────────────────────────── */}
        <g>
          <circle cx="320" cy="236" r="126" fill="url(#ha-halo)" />
          <polygon
            points={CRYSTAL_RING}
            fill="none"
            stroke="rgba(255,196,61,0.42)"
            strokeWidth="1.2"
            strokeDasharray="4 7"
            className="ha-pulse-ring"
          />
          <polygon points={CRYSTAL} fill="url(#ha-crystal)" />
          {/* грани */}
          <polygon points="320,172 375.4,204 375.4,268 320,300" fill="#D96A0C" opacity="0.34" />
          <polygon points="320,172 375.4,204 320,236" fill="#FFF3C4" opacity="0.4" />
          <polygon points="320,236 375.4,268 320,300 264.6,268" fill="#B9580B" opacity="0.24" />
          <polyline points="264.6,204 264.6,268 320,300" fill="none" stroke="#FFF6D8" strokeOpacity="0.65" strokeWidth="1.6" strokeLinejoin="round" />
          <polygon points={CRYSTAL_INNER} fill="rgba(255,255,255,0.09)" stroke="rgba(255,255,255,0.55)" strokeWidth="1.2" />
          {/* молния */}
          <path
            d="M36.4 13 17.5 37.2h11.9L25.6 52 46.5 26.2H33.9L36.4 13Z"
            fill="#FFFBEF"
            transform="translate(320 236) scale(1.5) translate(-32 -32.5)"
          />
          {/* блик */}
          <path d="M 297 188 l 2.2 -6.5 l 2.2 6.5 l 6.5 2.2 l -6.5 2.2 l -2.2 6.5 l -2.2 -6.5 l -6.5 -2.2 z" fill="#FFFDF4" className="ha-twinkle" />
        </g>

        {/* ── Орбитальные кольца ────────────────────────────────────── */}
        <g className="ha-orbit ha-orbit--a">
          <ellipse
            cx="320"
            cy="240"
            rx="150"
            ry="52"
            transform="rotate(-20 320 240)"
            fill="none"
            stroke="rgba(255,196,61,0.42)"
            strokeWidth="1.3"
            strokeDasharray="2 9"
            strokeLinecap="round"
          />
          <circle cx="461" cy="189" r="9" fill="#FFC43D" opacity="0.22" />
          <circle cx="461" cy="189" r="3.4" fill="#FFD76A" />
        </g>
        <g className="ha-orbit ha-orbit--b">
          <ellipse
            cx="320"
            cy="240"
            rx="124"
            ry="43"
            transform="rotate(22 320 240)"
            fill="none"
            stroke="rgba(87,211,224,0.38)"
            strokeWidth="1.2"
            strokeDasharray="22 8 3 8"
            strokeLinecap="round"
          />
          <circle cx="216" cy="197" r="2.8" fill="#7FE3EC" />
        </g>

        {/* ── Разряды ───────────────────────────────────────────────── */}
        <Arc d="M 264 224 L 244 212 L 232 222 L 212 204 L 198 212 L 178 198" delay={0} />
        <Arc d="M 378 252 L 398 240 L 406 252 L 424 232 L 438 240 L 456 216 L 466 204" delay={-1.1} />

        {/* ── Искры ─────────────────────────────────────────────────── */}
        <g className="ha-sparks">
          <circle cx="122" cy="150" r="2" fill="#FFC43D" />
          <circle cx="506" cy="128" r="1.7" fill="#57D3E0" />
          <circle cx="574" cy="344" r="2.2" fill="#FFC43D" />
          <circle cx="62" cy="330" r="1.6" fill="#FFC43D" />
          <circle cx="420" cy="116" r="1.5" fill="#FFE08A" />
          <circle cx="244" cy="118" r="1.4" fill="#57D3E0" />
          <circle cx="138" cy="230" r="1.5" fill="#FFE08A" />
        </g>
      </svg>

      {/* ── Плавающие карточки показателей ─────────────────────────── */}
      <div className="hero-art__card hero-art__card--income" aria-hidden="true">
        <span className="hero-art__card-label">Доход в секунду</span>
        <span className="hero-art__card-row">
          <strong className="hero-art__card-value hero-art__card-value--amber">+{income}</strong>
          <svg className="hero-art__spark" viewBox="0 0 56 22" width="56" height="22" aria-hidden="true">
            <defs>
              <linearGradient id="ha-spark-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#FFC43D" stopOpacity="0.35" />
                <stop offset="1" stopColor="#FFC43D" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d="M1 18 L9 14 L17 16 L25 9 L33 11 L41 5 L55 2 L55 22 L1 22 Z" fill="url(#ha-spark-fill)" />
            <polyline
              points="1,18 9,14 17,16 25,9 33,11 41,5 55,2"
              fill="none"
              stroke="#FFC43D"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="55" cy="2" r="2.4" fill="#FFF2C8" />
          </svg>
        </span>
      </div>

      <div className="hero-art__card hero-art__card--peak" aria-hidden="true">
        <span className="hero-art__card-label">Пик спроса</span>
        <span className="hero-art__card-row">
          <strong className="hero-art__card-value hero-art__card-value--orange">{peak}</strong>
          <span className="hero-art__card-note">ещё 14 с</span>
        </span>
        <span className="hero-art__meter">
          <span className="hero-art__meter-fill" />
        </span>
      </div>

      <div className="hero-art__card hero-art__card--era" aria-hidden="true">
        <span className="hero-art__card-hex">
          <Icon name="plasma" size={16} />
        </span>
        <span className="hero-art__card-col">
          <span className="hero-art__card-label">Эпоха V</span>
          <strong className="hero-art__card-era">Плазма</strong>
        </span>
      </div>
    </div>
  );
}
