# Архитектура «АМПЕРИИ»

Краткий обзор того, как устроен проект: что где лежит, как ходят данные и где искать точки расширения. Полные контракты модулей — в [`CONTRACTS.md`](./CONTRACTS.md), [`UI.md`](./UI.md) и [`THREE.md`](./THREE.md).

## Общая схема

```
                    ┌──────────────────────────── shared/ ───────────────────────────┐
                    │  config.js  map.js  power.js  engine.js  ai.js  snapshot.js   │
                    └────────────────────────────────────────────────────────────────┘
                          ▲                        ▲                         ▲
        импорт (Vite)     │        импорт (ESM)    │        импорт (ESM)     │
┌─────────────────────────┴──────────┐   ┌─────────┴───────────┐   ┌─────────┴──────────────┐
│ client/ (React 19 + Vite)          │   │ server/ (Node 22)   │   │ scripts/ + tests/      │
│  Zustand-стор → экраны и HUD       │◀──│ Express 5 +         │   │ simulate.js, Vitest    │
│  Three.js-сцена, звук, туториал    │WS │ Socket.IO 4         │   │                        │
└────────────────────────────────────┘   └─────────┬───────────┘   └────────────────────────┘
                                                   │ fs (tmp + rename)
                                                   ▼
                                           DATA_DIR/store.json
                                           (профили и лидерборд)
```

Ключевая идея: **вся игровая логика живёт в `shared/`** и не знает, где выполняется. Один и тот же движок крутится:

- **оффлайн** — прямо в браузере (`client/src/lib/offlineGame.js`), боты считаются там же;
- **онлайн** — на сервере (`server/src/rooms.js`), клиент получает только снапшоты и отправляет действия.

## `shared/` — игровое ядро

| Модуль | Назначение |
| --- | --- |
| `config.js` | Весь баланс: цель `$1 000 000`, старт `$7 500`, 5 эпох, 7 зданий, 4 города, 7 уровней кабеля, пик спроса (90 с цикл, последние 20 с — ×1.5), лимиты портов, множители уровней `[0, 1, 1.6, 2.4, 3.6, 5]`. Хелперы стоимости/времени/мощности. |
| `map.js` | Сетка `28×18`, река (`WATER_TILES`), клетки городов, L-образная трасса кабеля `getWirePathTiles(a, b)`, проверки проходимости. |
| `power.js` | `computePower(player, elapsed)` — чистый расчёт сети. |
| `engine.js` | Состояние матча, действия, тик (см. ниже). |
| `ai.js` | Бот: только `applyAction`, память в `player._ai`. |
| `snapshot.js` | Безопасные JSON-снапшоты для клиента. |

### Сеть и потоки (`power.js`)

1. Строится граф: узлы — все здания игрока и купленные выходы `exit:<cityId>`, рёбра — кабели с пропускной способностью по текущему уровню линии.
2. Аккумуляторы распределяются по генераторам компонента: не более 2 на генератор, каждый даёт ×2 к базовой мощности (`effective = min(B, 2·G)`), сначала усиливаются самые мощные генераторы.
3. Доход считается как поток от генераторов к выходам. Выходы добавляются в порядке убывания тарифа, после каждого добавления поток донаращивается алгоритмом Диница (Dinic) по остаточной сети. Прирост потока × тариф выхода = доход через этот выход.
4. `revenuePerSec = baseRevenuePerSec × множитель пика`; `power.warnings` сигнализирует о лишних аккумуляторах и т.п.

### Движок (`engine.js`)

- `createGame({ players, goal, seed })` — создаёт `GameState`: игроки, лента событий `feed` (до 40 записей), `elapsed`, `status`.
- `applyAction(state, playerId, action)` — единственный способ изменить состояние игрока. Действия: `build`, `wire`, `upgrade`, `demolish`, `research`, `buy_city`. Возвращает `{ ok: true, ... }` либо `{ ok: false, code, error }` с готовой русской строкой ошибки. Все проверки (эпоха, клетка, деньги, порты, длина линии, статус стройки) — здесь.
- `tickGame(state, dt)` — двигает `elapsed`, таймеры строек/улучшений, начисляет доход (`incomePerSec × dt`), проверяет победителя (`cash >= goal`), пишет события в `feed`. После победы `status = 'finished'`, дальнейшие действия отклоняются.
- `getNode`, `getResearchStatus`, `getUpgradeQuote`, `getDemolishQuote` — запросы для UI (цены, таймеры, доступность).
- Постройка и улучшение идут в реальном времени: здание во время стройки — узел сети, но не производит энергии; снос возвращает 50% вложений и удаляет инцидентные кабели.

### Боты (`ai.js`)

Бот честно играет через `applyAction` и хранит память в `player._ai` (снапшот вырезает поля с `_`). Стратегия: трансформатор-хаб в (12, 8), к которому все четыре города в пределах 16 клеток; слоты генераторов вокруг хаба с двумя аккумуляторами; сравнение окупаемости вложений; обязательные исследования и станции — в приоритете. Сложность (`easy` / `normal` / `hard`) меняет только скорость решений (`thinkInterval` 3.5 / 1.25 / 0.45 с), осторожность трат и приоритеты — без читов и бонусов к экономике.

### Снапшоты (`snapshot.js`)

`buildSnapshot(state, selfId)` → `{ goal, elapsed, status, winnerId, finishedAt, peak, self, standings, feed, results, serverTime }`. `self` — полное состояние игрока (без служебных полей), `standings` — живые позиции без выбывших, `results` — итоговая таблица после финиша. `buildStandings` и `buildResults` используются и сервером, и клиентом.

## Сервер (`server/src/`)

| Файл | Роль |
| --- | --- |
| `index.js` | Фабрика `createAppServer({ dataDir, port, serveStatic, ... })`: Express 5, CORS, REST API, Socket.IO, раздача `dist/` со SPA-fallback, автозапуск при `node server/src/index.js` и корректное завершение по `SIGINT`/`SIGTERM` (с сохранением профилей). |
| `store.js` | `ProfileStore` — профили и агрегаты лидерборда в `DATA_DIR/store.json`. Запись атомарная (`tmp` + `rename`) с дебаунсом ~1 с; при завершении матча — немедленный `flush()`. |
| `rooms.js` | `RoomManager` — комнаты, участники, чат, готовность, старт/реванш, игровой цикл, запись результатов, очистка «осиротевших» комнат. |
| `protocol.js` | Имена событий Socket.IO и лимиты (комнаты, имена, чат, TTL) в одном месте. |

### HTTP API

- `GET /api/health` → `{ ok: true, service: 'amperia', rooms, players, online, uptime, version }`.
- `GET /api/leaderboard` → `{ updatedAt, leaders: [...] }` — до 20 профилей с сыгранными матчами, сортировка: победы ↓, лучшее время ↑, суммарный заработок ↓.
- `GET /api/profile/:playerId` → профиль или `404`.
- `POST /api/profile` → создать/обновить имя, компанию, цвет.
- Всё остальное (GET, не `/api` и не `/socket.io`) отдаёт `dist/index.html`, если сборка существует; иначе на `/` возвращается JSON-подсказка выполнить `npm run build`.

### Socket.IO

Клиент и сервер общаются событиями с ack-колбэком (см. таблицу в `CONTRACTS.md`, раздел 9). Основные группы:

- профиль: `profile:hello` (регистрация, привязка сокета, восстановление после реконнекта);
- лобби: `lobby:list`, `lobby:rooms`, `lobby:stats`;
- комната: `room:create/join/leave/update/setReady/start/rematch/backToLobby/chat` и `room:state` / `room:chat`;
- матч: `game:action` (ack = результат действия движка), `game:start`, `game:snapshot`, `game:finished`.

### Серверный игровой цикл

- Один общий `setInterval` (по умолчанию `TICK_MS = 200` мс, 5 Гц) обходит комнаты в статусе `playing`.
- `dt` вычисляется по `performance.now()` и ограничивается диапазоном 0.05…0.5 с, чтобы пауза процесса не «прокручивала» экономику.
- На каждом тике: `tickGame(state, dt)` → `botTick` для каждого активного бота → `_emitSnapshots(room)` каждому человеку (персональный снапшот с его `self`).
- При завершении матча: `room.status = 'ended'`, результаты людей один раз записываются в `ProfileStore` (победителю `wins + 1`, всем — `games`, `bestCash`, `totalEarned`, лучшее время), отправляются финальный снапшот и `game:finished`, обновляются `lobby:rooms` и `lobby:stats`.
- Выход из идущего матча помечает игрока `abandoned`: его доход не начисляется, он не побеждает и не попадает в итоговую таблицу.
- Комнаты и матчи живут **в памяти процесса**; на диск пишутся только профили/лидерборд.

## Клиент (`client/src/`)

| Слой | Файлы | Роль |
| --- | --- | --- |
| Точка входа | `main.jsx`, `App.jsx` | Шрифты Unbounded/Manrope, токены и база; выбор экрана (`landing`/`lobby`/`game`), глобальные модалки и тосты, инициализация сокета, синхронизация профиля и настроек звука, `document.title`. Ошибки рендера ловит `ErrorBoundary` с заглушкой «Что-то замкнуло». |
| Стор | `lib/useGameStore.js` | Zustand: `screen`, `profile`, `connection`, `rooms`, `room`, `game`, `gameMeta`, `leaders`, `toasts`, `settings`, `modal` + действия. Профиль и настройки сохраняются в `localStorage` (`amperia_profile_v1`, `amperia_settings_v1`). |
| Профиль | `lib/profile.js` | `loadProfile`/`saveProfile`, санитизация, генерация `playerId` (UUID). |
| Сеть | `lib/socket.js` | Singleton Socket.IO-клиента, все подписки и обёртки над событиями (`createRoom`, `joinRoom`, `leaveRoom`, `setReady`, `startRoom`, `rematchRoom`, `backToLobby`, `sendChat`, `refreshRooms`, `refreshLeaders`, `refreshHealth`, `emitAck`). |
| Оффлайн | `lib/offlineGame.js` | Локальный матч: `createGame` + `setInterval` 100 мс (`tickGame` + `botTick`), `buildSnapshot` → стор; `startOfflineGame`, `restartOfflineGame`, `stopOfflineGame`, `applyOfflineAction`. |
| Действия | `lib/gameActions.js` | Единые `sendGameAction`, `requestRematch`, `leaveMatch`, `backToLobbyAction`, `leaveRoomAction` для обоих режимов. |
| Звук | `lib/sound.js` | Синтез SFX на WebAudio без файлов; контекст создаётся только после жеста пользователя; громкость и вкл/выкл приходят из `settings`. |
| Туториал | `lib/tutorial.js` | `getGoalHint(self, snapshot)` — динамическая подсказка-цель для `TutorialCard`. |
| Экраны | `pages/LandingPage.jsx`, `pages/LobbyPage.jsx`, `pages/GamePage.jsx` | Лендинг, лобби (профиль, комнаты, чат, боты), игровой экран. |
| UI | `components/ui/*` | `Modal`, `Icon`, `Logo`, `RulesModal`, `SettingsModal`, `ToastHost`, `ErrorBoundary`. |
| Игра | `components/game/*` | HUD (`TopBar`, `RaceBar`, `BuildBar`, `TutorialCard`, `EventFeed`, `IntroBanner`, `ModeBanner`, `HoverTooltip`), панели (`RightPanel` и `panel/*`), оверлеи (`GameMenu`, `GameOverOverlay`). |
| Сцена | `three/*` | Three.js-диорама (см. ниже). |
| Стили | `styles/*` | `tokens.css` (переменные), `base.css` (reset, кнопки, поля, панели) и стили страниц/компонентов; каждый модуль импортирует свой CSS. |

### Поток данных в браузере

1. `main.jsx` подключает шрифты, `tokens.css`, `base.css` и монтирует `<App />` в `#root`.
2. `App` вызывает `initSocket(() => profile)` (идемпотентно), первично обновляет лидерборд и `/api/health`, подписывается на изменения профиля (шлёт `profile:hello`) и `settings` (применяет звук).
3. `socket.js` на `connect` отправляет `profile:hello`; ответ может вернуть игрока в лобби или в идущий матч (реконнект).
4. Онлайн-матч: `game:start` / `game:snapshot` кладут снапшот в стор; `GamePage` передаёт его в `SceneManager.updateState`, а действия уходят через `sendGameAction` → `game:action`.
5. Оффлайн-матч: `startOfflineGame` создаёт движок в браузере и тем же способом кладёт снапшоты в стор — UI не различает режимы, кроме метаданных `gameMeta.mode`.
6. Настройки (`sound`, `volume`, `quality`, `showHints`, `cameraShake`) читаются из стора компонентами и `App`; `quality` переключает `SceneManager.setQuality`.

## 3D-сцена (Three.js r188)

Вся графика процедурная (без внешних моделей и текстур), поэтому работает офлайн и на GitHub Pages. Стилизованная диорама: парящий «остров» `28×18`, река, четыре города-выхода, здания и ЛЭП.

| Файл | Ответственность |
| --- | --- |
| `three/layout.js` | Перевод клеток в мировые координаты, границы поля, высоты проводов. |
| `three/materials.js` | Палитра сцены, canvas-текстуры, материалы, `disposeObject`, детерминированный `seededRandom`. |
| `three/terrain.js` | Остров, анимированная вода, декор, свет, «стол» под островом; `update(t, dt)`, `setQuality`, `dispose`. |
| `three/models.js` | Процедурные модели 7 зданий (включая ghost/blueprint-голограммы) и городов (в т.ч. закрытые), их анимации `tick`. |
| `three/wires.js` | `WireLayer`: кабели по трассе `getWirePathTiles`, опоры, провисание, импульсы энергии, превью линии. |
| `three/labels.js` | Canvas-спрайты: подписи, бейджи уровней, прогресс, статусы. |
| `three/CameraController.js` | Изометрическая камера: панорама ПКМ-перетаскиванием, зум колесом, поворот Q/E, `Home` — сброс; ограничения по границам. |
| `three/SceneManager.js` | Оркестратор: рендерер, цикл анимации, синхронизация со снапшотом (`updateState`), режимы взаимодействия (`setInteraction`), выбор объектов, подсветка клеток, тултипы (`onHover`), фокус камеры, `resize`, `setQuality`, `dispose`. |

`SceneManager` создаётся один раз в `GamePage`; колбэки читают актуальное состояние через `ref`, чтобы не пересоздавать сцену. Клавиатуру (`Esc`, `1–7`, `C`, `X`, `U`, `Delete`) обрабатывает `GamePage` по `event.code` (работает в русской раскладке), камеру (`Q/E/Home`) — `CameraController`. При ошибке инициализации сцены `GamePage` показывает DOM-заглушку с кнопкой выхода.

## Безопасность и валидация

- **Авторитетный сервер.** Клиент не может изменить экономику: любое игровое действие проходит `applyAction` на сервере и проверяется движком (эпоха, клетка, деньги, порты, статус матча). Ответственность за результат — на сервере; клиент лишь отображает снапшот.
- **Origin/CORS.** Same-origin разрешён всегда; при заданном `CLIENT_ORIGIN` (список через запятую) допускаются только перечисленные origin'ы; без него дополнительно разрешены только localhost/127.0.0.1 (для dev). Та же проверка используется для Socket.IO (`allowRequest`, `cors.origin`).
- **Лимиты входа.** JSON-тело ограничено 32 КБ, буфер Socket.IO — 1 МБ; имена 2–18 символов, компании 2–22, названия комнат 2–28, чат до 200 символов с паузой 0.5 с, не более 60 сообщений в комнате, до 100 комнат, до 4 игроков в комнате.
- **Санитизация.** Управляющие символы вырезаются, пробелы схлопываются, `playerId` проверяется по формату, цвет — только из палитры или корректный hex; тексты ошибок движка — готовые русские строки, без утечки внутренних деталей.
- **Снапшоты.** `buildSnapshot` вырезает служебные поля (`_ai` и любые `_*`), поэтому память ботов не уходит клиентам.
- **Секретов нет.** Проект не использует API-ключи и БД; единственные данные — `store.json` в `DATA_DIR`. Файл не коммитится (см. `.gitignore`), в Docker вынесен в том.
- **Устойчивость.** Ошибки сокета/сети не роняют UI (тосты, `ErrorBoundary`, таймауты ack 8 с, fetch 6 с); сервер перехватывает ошибки Express и некорректный JSON, а при `SIGINT`/`SIGTERM` сохраняет профили.

## Тесты и проверки

- `npm test` — Vitest (`tests/*.test.js`): движок, власть/потоки (включая `wireLoads` и флаг `needsUpgrade`), снапшоты и `empires` для мини-карт соперников, сервер (комнаты, сокет-события, хранилище), туториал, боты, звук, подсказки инструментов — **7 файлов, 203 теста**.
- `npm run simulate` — быстрый прогон матчей ботами без реальных задержек: 4 normal-бота приходят к $1M за ~38 минут (плазма исследована и построена).
- `npm run e2e` — сквозной сценарий в реальном браузере (Playwright + Chrome/Edge): **69 проверок** (лендинг и модалки, оффлайн-матч со стройкой/кабелями/аккумуляторами/энергобалансом/полями соперников/улучшением/камерой/красной перегруженной магистралью/скрытием подсказок, онлайн-лобби и матч, финиш с оверлеем победы/реваншем/лидербордом, мобильный лендинг), скриншоты в `docs/screenshots/`.
- `npm run build` — production-сборка клиента в `dist/` (её раздаёт сервер или GitHub Pages).

## Структура репозитория

```
client/
  index.html              HTML-шаблон Vite
  public/favicon.svg
  src/
    main.jsx, App.jsx
    pages/                LandingPage, LobbyPage, GamePage
    components/
      ui/                 Modal, Icon, Logo, RulesModal, SettingsModal, ToastHost, ErrorBoundary
      landing/            HeroArt, EraShowcase, HowItWorks, Leaderboard, Reveal
      lobby/              LobbyHeader, WelcomePanel, RoomList, RoomPanel, ChatPanel, MemberSlot,
                          BotStepper, DifficultyControl, CreateRoomDialog, ProfileDialog, lobbyUtils
      game/               HUD-компоненты, panel/*, GameMenu, GameOverOverlay
    lib/                  store, socket, profile, offlineGame, gameActions, sound, tutorial, format
    three/                SceneManager, CameraController, terrain, models, wires, labels, materials, layout
    styles/               tokens, base + стили страниц и компонентов
server/src/               index.js, rooms.js, store.js, protocol.js
shared/                   config.js, map.js, power.js, engine.js, ai.js, snapshot.js
scripts/simulate.js       прогон матчей ботами
tests/                    модульные и серверные тесты (Vitest)
docs/                     CONTRACTS.md, UI.md, THREE.md, ARCHITECTURE.md, DEPLOY.md, AGENTS.md, screenshots/
.github/workflows/        ci.yml, pages.yml
render.yaml, Dockerfile, .dockerignore
```

## Куда смотреть дальше

- Развёртывание: [`DEPLOY.md`](./DEPLOY.md).
- Реестр рабочих потоков и статусов: [`AGENTS.md`](./AGENTS.md).
- Контракты и баланс: [`CONTRACTS.md`](./CONTRACTS.md), `shared/config.js`.
