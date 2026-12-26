/**
 * Единый набор линейных SVG-иконок АМПЕРИИ.
 * Использование: <Icon name="bolt" size={20} />
 * Иконки зданий: mini, battery, transformer, steam, hydro, nuclear, plasma.
 */
const PATHS = {
  bolt: <path d="M13 2 4.5 13.5h6L10 22l9-12h-6.2L13 2Z" />,
  play: <path d="M7 4.8v14.4L20 12 7 4.8Z" />,
  download: <path d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4 19h16" />,
  trophy: (
    <>
      <path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" />
      <path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8M9 17h6v3H9z" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M2.8 20a6.2 6.2 0 0 1 12.4 0M16 5.2a3 3 0 0 1 0 5.7M17.6 14.3A5.6 5.6 0 0 1 21.2 20" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  bot: (
    <>
      <rect x="4" y="8" width="16" height="12" rx="3" />
      <path d="M12 8V4M8 4h8M8.5 13h.01M15.5 13h.01M9 17h6M2 13v3M22 13v3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.2 2" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z" />
      <path d="M15.5 9a4.5 4.5 0 0 1 0 6M18.3 6.5a8 8 0 0 1 0 11" />
    </>
  ),
  volumeOff: (
    <>
      <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.4 9.2a2.7 2.7 0 0 1 5.2.9c0 1.8-2.6 2.3-2.6 3.9M12 17.3h.01" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5" />
    </>
  ),
  unlock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
      <path d="M8 10.5V7.5a4 4 0 0 1 7.7-1.5M12 14.5v2.5" />
    </>
  ),
  arrowRight: <path d="M4 12h16M14 6l6 6-6 6" />,
  arrowLeft: <path d="M20 12H4M10 6l-6 6 6 6" />,
  arrowUpRight: <path d="M7 17 17 7M8 7h9v9" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  crown: <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8Z" />,
  send: <path d="M21 3 3 10.5l7 2.5 2.5 7L21 3ZM10 13l4.5-4.5" />,
  refresh: <path d="M20 7v5h-5M4 17v-5h5M6.1 8.5A7 7 0 0 1 19.5 10M17.9 15.5A7 7 0 0 1 4.5 14" />,
  logout: <path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M9 12h12M16 7l5 5-5 5" />,
  login: <path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M15 12H3M7 7l-5 5 5 5" />,
  home: <path d="m3 11 9-8 9 8M5.5 9.5V21h13V9.5M9.5 21v-6h5v6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  target: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.2" />
    </>
  ),
  chart: <path d="M4 20V4M4 20h16M8 16v-5M12.5 16V7M17 16v-8" />,
  trendUp: <path d="m3 17 6-6 4 4 8-9M15 6h6v6" />,
  coin: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M14.8 8.8c-.6-.8-1.6-1.2-2.8-1.2-1.8 0-3.2 1-3.2 2.4 0 3.6 6.4 1.6 6.4 5.1 0 1.5-1.5 2.5-3.4 2.5-1.4 0-2.5-.5-3.2-1.3M12 5.5v2M12 17.7v1.8" />
    </>
  ),
  wallet: (
    <>
      <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h11.5A2.5 2.5 0 0 1 20 7.5v11a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5v-11Z" />
      <path d="M3.5 9.5h13a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-13M15 13h.01" />
    </>
  ),
  city: (
    <>
      <path d="M3 21h18M5 21V9l5-3v15M10 21V4l7 3v14M17 21v-9l3 2v7" />
      <path d="M7 11h.5M7 14.5h.5M13 9h.5M13 12.5h.5M13 16h.5" />
    </>
  ),
  building: (
    <>
      <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
      <path d="M9 8h.01M12 8h.01M15 8h.01M9 12h.01M12 12h.01M15 12h.01M10 20.5v-4h4v4" />
    </>
  ),
  upgrade: <path d="M12 20V5M6 11l6-6 6 6M4 20h16" />,
  cable: (
    <>
      <path d="M4 18c0-9 5-12 10-9 3.5 2 4 7 6 9" />
      <rect x="1.8" y="16.2" width="4.4" height="4.4" rx="1" />
      <rect x="17.8" y="16.2" width="4.4" height="4.4" rx="1" />
      <path d="M14 4l-3 5h3l-2 4" />
    </>
  ),
  demolish: (
    <>
      <path d="M4 20h16M6 20V9h6v11M12 9V4h8v8h-3M15 12v8M9 13h.01M9 16.5h.01M16 7h.01" />
    </>
  ),
  cursor: <path d="m5 3 14 8.5-6.2 1.6L10 20 5 3Z" />,
  mouse: (
    <>
      <rect x="6.5" y="2.5" width="11" height="19" rx="5.5" />
      <path d="M12 6v4M6.5 11h11" />
    </>
  ),
  zoom: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5 5M8 10.5h5M10.5 8v5" />
    </>
  ),
  rotate: <path d="M20 9a8 8 0 1 0 .5 5M20 4v5h-5" />,
  move: <path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3" />,
  shield: <path d="M12 3 4.5 6v5.5c0 4.5 3 8 7.5 9.5 4.5-1.5 7.5-5 7.5-9.5V6L12 3Z" />,
  sparkles: <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" />,
  flame: <path d="M12 22c4 0 7-2.8 7-7 0-3.5-2.2-5.8-4.5-8.2C13.2 5.5 12.6 3.6 12.6 2c-3 2.2-5.8 6.5-5.8 11.3C6.8 18.6 8.8 22 12 22Z" />,
  star: <path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8L12 3Z" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.7h.01" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3 2.5 20h19L12 3Z" />
      <path d="M12 9v5M12 17h.01" />
    </>
  ),
  wifi: <path d="M2.5 8.5a14 14 0 0 1 19 0M5.8 12.3a9.2 9.2 0 0 1 12.4 0M9 16a4.5 4.5 0 0 1 6 0M12 19.5h.01" />,
  wifiOff: <path d="M3 3l18 18M8.5 8.8a14 14 0 0 1 13 1.7M6 12.5a9.2 9.2 0 0 1 2.7-1.7M10.2 16.1a4.5 4.5 0 0 1 3.8.1M2.5 8.5a14 14 0 0 1 3-2M12 19.5h.01" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  trash: <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5" />,
  edit: <path d="M4 20h4L19.5 8.5l-4-4L4 16v4ZM13.5 6.5l4 4" />,
  gpu: <path d="M4 6h16v12H4zM8 10h8v4H8zM2 10h2M2 14h2M20 10h2M20 14h2M9 18v2M15 18v2" />,
  flag: <path d="M5 22V3M5 4h13l-2.5 4L18 12H5" />,
  list: <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />,
  // Иконки зданий / энергий
  mini: (
    <>
      <rect x="3.5" y="11" width="14" height="9" rx="2" />
      <path d="M6.5 11V8h5v3M17.5 14h3v6h-3M9 20v1.5M6 20v1.5M12 20v1.5M18.5 5.5l-2 4h2.6l-2 4" />
    </>
  ),
  battery: (
    <>
      <rect x="7" y="5" width="10" height="16" rx="2.5" />
      <path d="M10 2.5h4V5M12.6 8.5l-2 3.4h2.8l-2 3.6" />
    </>
  ),
  transformer: (
    <>
      <rect x="4" y="9" width="6" height="11" rx="2.5" />
      <rect x="14" y="9" width="6" height="11" rx="2.5" />
      <path d="M7 9V6M17 9V6M7 6h10M12 12v5M3 20h18" />
    </>
  ),
  steam: (
    <>
      <path d="M6 21c1.2-5 2-8.5 3.6-12h4.8C16 12.5 16.8 16 18 21H6Z" />
      <path d="M9 6.5c-1.3-1.2 1.3-2.2 0-3.5M12.5 6c-1.3-1.3 1.3-2.5 0-3.8M15.5 6.6c-1-1 .9-1.8 0-3M19 21h2" />
    </>
  ),
  hydro: (
    <>
      <path d="M3 8h18v12H3zM3 13h18M8 8v12M16 8v12" />
      <path d="M4.5 17.5c1.5-1 3-1 4.5 0M10.5 17c1.5-1 3-1 4.5 0M15.5 18.5c1.5-1 3-1 4.5 0M7 4.5c1.5-1.2 3-1.2 4.5 0M13 4c1.5-1 3-1 4.5 0" />
    </>
  ),
  nuclear: (
    <>
      <path d="M4 20a8 8 0 0 1 16 0H4Z" />
      <path d="M4 20h16M12 12V7M9.2 8.2l2.8 3.3 2.8-3.3M12 4.5V3M6.2 12.5H4.5M19.5 12.5h-1.7" />
    </>
  ),
  plasma: (
    <>
      <ellipse cx="12" cy="12" rx="9" ry="4.2" />
      <ellipse cx="12" cy="12" rx="4.2" ry="9" />
      <circle cx="12" cy="12" r="2.2" />
      <path d="M12 2v1.5M12 20.5V22M2 12h1.5M20.5 12H22" />
    </>
  ),
};

export const BUILDING_ICON_NAMES = ['mini', 'battery', 'transformer', 'steam', 'hydro', 'nuclear', 'plasma'];
export const ICON_NAMES = Object.keys(PATHS);

export function Icon({ name, size = 20, strokeWidth = 1.8, className = '', style, ...rest }) {
  const glyph = PATHS[name] || PATHS.bolt;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`icon ${className}`.trim()}
      style={style}
      {...rest}
    >
      {glyph}
    </svg>
  );
}

export default Icon;
