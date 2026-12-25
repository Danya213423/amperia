/**
 * Логотип «АМПЕРИЯ»: янтарная молния в гексагональном контуре + словесный знак.
 * Варианты: size = 'sm' | 'md' | 'lg' | 'xl', compact (только знак).
 */
export function LogoMark({ size = 40, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="amp-mark-grad" x1="12" y1="6" x2="52" y2="58" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFE08A" />
          <stop offset="0.5" stopColor="#FFC43D" />
          <stop offset="1" stopColor="#F59A16" />
        </linearGradient>
      </defs>
      <path
        d="M32 2.8 56.4 17v28L32 59.2 7.6 45V17L32 2.8Z"
        fill="#0E171A"
        stroke="#FFC43D"
        strokeOpacity="0.55"
        strokeWidth="2.4"
      />
      <path
        d="M32 8.2 51.6 19.6v22.8L32 53.8 12.4 42.4V19.6L32 8.2Z"
        stroke="#FFC43D"
        strokeOpacity="0.2"
        strokeWidth="1.4"
      />
      <path d="M36.4 13 17.5 37.2h11.9L25.6 52 46.5 26.2H33.9L36.4 13Z" fill="url(#amp-mark-grad)" />
      <circle cx="47.5" cy="14.5" r="2.6" fill="#FFC43D" />
      <circle cx="16.5" cy="49.5" r="1.8" fill="#FFC43D" opacity="0.65" />
    </svg>
  );
}

export function Logo({ size = 'md', compact = false, className = '', onClick, as: Tag = 'div' }) {
  const dims = { sm: 30, md: 38, lg: 48, xl: 64 };
  const mark = dims[size] || dims.md;
  return (
    <Tag
      className={`brand-logo brand-logo--${size} ${compact ? 'brand-logo--compact' : ''} ${className}`.trim()}
      onClick={onClick}
      style={{ display: 'inline-flex', alignItems: 'center', gap: size === 'sm' ? 8 : 11, lineHeight: 1 }}
    >
      <LogoMark size={mark} />
      {!compact && (
        <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 4 }}>
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 800,
              fontSize: size === 'sm' ? 15 : size === 'lg' ? 24 : size === 'xl' ? 32 : 19,
              letterSpacing: '0.08em',
              color: 'var(--text)',
            }}
          >
            АМПЕРИЯ
          </span>
          {size !== 'sm' && (
            <span
              style={{
                fontFamily: 'var(--font-body)',
                fontWeight: 800,
                fontSize: size === 'lg' || size === 'xl' ? 9.5 : 8,
                letterSpacing: '0.28em',
                color: 'var(--text-dim)',
                textTransform: 'uppercase',
              }}
            >
              Энергетическая гонка
            </span>
          )}
        </span>
      )}
    </Tag>
  );
}

export default Logo;
