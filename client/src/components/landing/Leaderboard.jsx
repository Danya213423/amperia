import { formatMoney, formatTime, plural } from '@/lib/format.js';
import Icon from '@/components/ui/Icon.jsx';
import Reveal from './Reveal.jsx';

const LIMIT = 8;
const FALLBACK_COLOR = '#FFC43D';

function hexToRgba(hex, alpha) {
  const raw = String(hex || '').trim();
  const m = /^#([0-9a-f]{6})$/i.exec(raw);
  if (!m) return `rgba(255, 196, 61, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatUpdated(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function normalizeLeaders(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item && typeof item === 'object')
    .map((item, i) => ({
      rank: Number.isFinite(Number(item.rank)) && Number(item.rank) > 0 ? Number(item.rank) : i + 1,
      playerId: item.playerId || `leader-${i}`,
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Игрок',
      company: typeof item.company === 'string' && item.company.trim() ? item.company.trim() : 'Без компании',
      color: typeof item.color === 'string' && item.color.trim() ? item.color.trim() : FALLBACK_COLOR,
      wins: Number.isFinite(Number(item.wins)) ? Math.max(0, Math.round(Number(item.wins))) : 0,
      games: Number.isFinite(Number(item.games)) ? Math.max(0, Math.round(Number(item.games))) : 0,
      bestTimeSec: Number.isFinite(Number(item.bestTimeSec)) && Number(item.bestTimeSec) > 0 ? Number(item.bestTimeSec) : null,
      totalEarned: Number.isFinite(Number(item.totalEarned)) ? Number(item.totalEarned) : 0,
    }))
    .sort((a, b) => a.rank - b.rank);
}

function Skeleton() {
  return (
    <ul className="landing-board__list landing-board__list--skeleton" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="landing-board__row landing-board__row--skeleton">
          <span className="landing-skel landing-skel--rank" />
          <span className="landing-skel landing-skel--player" />
          <span className="landing-skel landing-skel--wins" />
          <span className="landing-skel landing-skel--time" />
          <span className="landing-skel landing-skel--earned" />
        </li>
      ))}
    </ul>
  );
}

export default function Leaderboard({
  leaders,
  online = false,
  loading = false,
  failed = false,
  updatedAt = null,
  profile = null,
  startingOffline = false,
  onRefresh,
  onPlayOnline,
  onPlayOffline,
}) {
  const rows = normalizeLeaders(leaders);
  const top = rows.slice(0, LIMIT);
  const rest = Math.max(0, rows.length - top.length);
  const updatedLabel = formatUpdated(updatedAt);
  const showSkeleton = loading && rows.length === 0 && !failed;

  const emptyTitle = failed && !online ? 'Зал славы ждёт подключения' : 'Зал славы пока пуст';
  const emptyText = online
    ? 'Сыграйте онлайн-матч и доведите империю до $1 000 000 первым — результат навсегда останется в таблице.'
    : 'Онлайн-лидерборд появится, когда сервер будет доступен. Оффлайн-игра работает прямо сейчас — прогресс сохраняется только в вашей партии.';

  return (
    <section id="leaders" className="landing-section landing-leaders" aria-labelledby="landing-leaders-title">
      <div className="landing-container">
        <div className="landing-leaders__head">
          <Reveal className="landing-leaders__intro">
            <span className="eyebrow">Зал славы</span>
            <h2 id="landing-leaders-title" className="landing-leaders__title">
              Лидеры <span className="landing-leaders__title-accent">энергорынка</span>
            </h2>
          </Reveal>
          <Reveal className="landing-leaders__lead" delay={90}>
            <p>
              Лучшие онлайн-матчи: победы, время до миллиона и суммарный заработок. Таблица обновляется после каждого
              завершённого онлайн-матча.
            </p>
          </Reveal>
        </div>

        <div className="landing-leaders__grid">
          <Reveal className="landing-leaders__main" delay={60}>
            <div className="panel landing-board">
              <div className="landing-board__head">
                <div className="landing-board__title">
                  <span className="landing-board__cup" aria-hidden="true">
                    <Icon name="trophy" size={18} />
                  </span>
                  <div>
                    <strong>Зал славы</strong>
                    <small>
                      {rows.length > 0
                        ? `Топ-${Math.min(top.length, LIMIT)} игроков${updatedLabel ? ` · обновлено в ${updatedLabel}` : ''}`
                        : 'Результаты онлайн-матчей'}
                    </small>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm landing-board__refresh"
                  onClick={onRefresh}
                  disabled={loading}
                  aria-label="Обновить лидерборд"
                >
                  <Icon name="refresh" size={14} className={loading ? 'landing-spin' : ''} />
                  <span>{loading ? 'Обновляем…' : 'Обновить'}</span>
                </button>
              </div>

              {top.length > 0 ? (
                <>
                  <div className="landing-board__cols" aria-hidden="true">
                    <span>№</span>
                    <span>Игрок</span>
                    <span>Победы</span>
                    <span>Лучшее время</span>
                    <span>Заработано</span>
                  </div>
                  <ol className="landing-board__list">
                    {top.map((row) => (
                      <li key={row.playerId} className="landing-board__row">
                        <span
                          className={`landing-board__rank${row.rank <= 3 ? ` is-rank-${row.rank}` : ''}`}
                          aria-label={`Место ${row.rank}`}
                        >
                          {String(row.rank).padStart(2, '0')}
                        </span>

                        <span className="landing-board__player">
                          <span
                            className="landing-board__avatar"
                            style={{
                              color: row.color,
                              borderColor: hexToRgba(row.color, 0.62),
                              backgroundColor: hexToRgba(row.color, 0.14),
                            }}
                            aria-hidden="true"
                          >
                            {initials(row.name)}
                          </span>
                          <span className="landing-board__who">
                            <strong>{row.name}</strong>
                            <small>{row.company}</small>
                          </span>
                        </span>

                        <span className="landing-board__stat landing-board__stat--wins">
                          <span className="landing-board__stat-label">Победы</span>
                          <strong className="num">{row.wins}</strong>
                        </span>

                        <span className="landing-board__stat landing-board__stat--time">
                          <span className="landing-board__stat-label">Лучшее время</span>
                          <strong className="num">{row.bestTimeSec ? formatTime(row.bestTimeSec) : '—'}</strong>
                        </span>

                        <span className="landing-board__stat landing-board__stat--earned">
                          <span className="landing-board__stat-label">Заработано</span>
                          <strong className="num">{row.totalEarned > 0 ? formatMoney(row.totalEarned, { compact: true }) : '—'}</strong>
                        </span>
                      </li>
                    ))}
                  </ol>

                  {(rest > 0 || !online) && (
                    <div className="landing-board__foot">
                      {rest > 0 && (
                        <span className="landing-board__more">
                          Ещё {rest} {plural(rest, ['игрок', 'игрока', 'игроков'])} — в лобби
                        </span>
                      )}
                      {!online && (
                        <span className="landing-board__offline">
                          <Icon name="wifiOff" size={13} />
                          Сервер недоступен: список может быть неполным. Оффлайн-игра доступна сразу.
                        </span>
                      )}
                    </div>
                  )}
                </>
              ) : showSkeleton ? (
                <div aria-busy="true" aria-live="polite">
                  <span className="sr-only">Загружаем лидерборд…</span>
                  <Skeleton />
                </div>
              ) : (
                <div className="landing-board__empty">
                  <span className="landing-board__empty-art" aria-hidden="true">
                    <svg viewBox="0 0 96 96" width="96" height="96" fill="none">
                      <defs>
                        <linearGradient id="lb-empty-grad" x1="20" y1="10" x2="78" y2="86" gradientUnits="userSpaceOnUse">
                          <stop stopColor="#FFE08A" />
                          <stop offset="1" stopColor="#FFAD1F" />
                        </linearGradient>
                      </defs>
                      <path d="M48 5 81 24v33L48 76 15 57V24L48 5Z" fill="#0E1A1E" stroke="rgba(255,196,61,0.35)" strokeWidth="1.5" />
                      <path d="M48 14 73 28.5v24L48 67 23 52.5v-24L48 14Z" stroke="rgba(255,196,61,0.16)" strokeWidth="1.2" />
                      <path
                        d="M33 30h9v9a6 6 0 0 1-6 6h-3v-15ZM63 30h-9v9a6 6 0 0 0 6 6h3V30ZM48 45v7M38 58h20M41 52h14v6H41z"
                        stroke="url(#lb-empty-grad)"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle cx="78" cy="20" r="2" fill="#57D3E0" />
                      <circle cx="18" cy="66" r="1.6" fill="#FFC43D" />
                    </svg>
                  </span>
                  <div className="landing-board__empty-copy">
                    <h3>{emptyTitle}</h3>
                    <p>{emptyText}</p>
                  </div>
                  <div className="landing-board__empty-actions">
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={onPlayOffline}
                      disabled={startingOffline}
                    >
                      <Icon name="bot" size={16} />
                      {startingOffline ? 'Запуск…' : 'Быстрая игра с ботами'}
                    </button>
                    <button type="button" className="btn btn--secondary" onClick={onPlayOnline}>
                      <Icon name="play" size={15} />
                      Играть онлайн
                    </button>
                  </div>
                </div>
              )}

              {top.length === 0 && !showSkeleton && (
                <p className="landing-board__notice">
                  <Icon name={online ? 'info' : 'wifiOff'} size={14} />
                  <span>
                    {online
                      ? 'Сервер на связи, но матчей пока не было. Ваша победа может стать первой.'
                      : 'Сервер недоступен — онлайн-лидерборд появится при подключении, а оффлайн-игра доступна прямо сейчас.'}
                  </span>
                </p>
              )}
            </div>
          </Reveal>

          <Reveal as="aside" className="panel landing-hall" delay={140} aria-label="Как попасть в Зал славы">
            <span className="eyebrow eyebrow--plain landing-hall__kicker">Путь к вершине</span>
            <h3 className="landing-hall__title">Как попасть в Зал славы</h3>

            <ol className="landing-hall__steps">
              <li>
                <span className="landing-hall__step-num" aria-hidden="true">
                  01
                </span>
                <div>
                  <strong>Создайте онлайн-комнату</strong>
                  <p>Позовите друзей или добавьте ботов — в матче от 2 до 4 игроков.</p>
                </div>
              </li>
              <li>
                <span className="landing-hall__step-num" aria-hidden="true">
                  02
                </span>
                <div>
                  <strong>Доведите сеть до $1 000 000</strong>
                  <p>Побеждает первый, кто накопит миллион наличными. При равенстве — у кого больше на счету.</p>
                </div>
              </li>
              <li>
                <span className="landing-hall__step-num" aria-hidden="true">
                  03
                </span>
                <div>
                  <strong>Результат сохранится</strong>
                  <p>Победы, лучшее время и заработок попадут в таблицу и останутся в вашем профиле.</p>
                </div>
              </li>
            </ol>

            {profile && (
              <div className="landing-hall__me">
                <span
                  className="landing-hall__me-dot"
                  style={{ backgroundColor: profile.color || FALLBACK_COLOR }}
                  aria-hidden="true"
                />
                <span className="landing-hall__me-text">
                  <small>Вы выступаете как</small>
                  <strong>
                    {profile.name || 'Игрок'} · {profile.company || 'Вольт-Компани'}
                  </strong>
                </span>
              </div>
            )}

            <button type="button" className="btn btn--primary btn--block landing-hall__cta" onClick={onPlayOnline}>
              <Icon name="play" size={16} />
              Играть онлайн
            </button>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
