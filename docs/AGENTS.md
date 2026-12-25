# Реестр работ и агентов «АМПЕРИИ»

Проект собран параллельными агентами с разделением по файлам и общим контрактом: [`CONTRACTS.md`](CONTRACTS.md), [`UI.md`](UI.md), [`THREE.md`](THREE.md). Ниже — фактический журнал работ и статусов на момент релиза.

## Как распределялась работа

- **Первая волна (5 сессий):** энергосеть (`power.js`), движок (`engine.js`), снапшоты, сервер (HTTP + Socket.IO + комнаты), клиентская база (`lib/*`: стор, сокет, профиль, формат, оффлайн-раннер, звук).
- **Вторая волна (6 сессий):** 3D-сцена (лид + террейн + модели + кабели + подписи), боты и симулятор.
- **Третья волна (7 сессий):** лендинг, модалки, лобби, верхний HUD, билд-бар и тултипы, правая панель, туториал и звук.
- **Четвёртая волна (4 сессии):** подсказки/тосты/меню, оверлей победы и интро, каркас приложения и точка входа, деплой и документация.
- Всего было запущено **22 сессии агентов**. После команды «не переходить за 15 агентов» **новые агенты не запускались**.
- Часть агентов была остановлена. Их задачи были **перераспределены уже существующим исполнителям** (без новых сессий):
  - **Лобби** (страница, компоненты комнаты, чат, диалоги, `lobby.css`) — принял агент модалок и дизайн-системы; лобби собрано и проверено двумя клиентами.
  - **`GamePage.jsx` + `game.css` + интеграция сцены** — принял лид 3D-сцены; экран собран, сцена состыкована с реальными HUD-компонентами.
  - **Деплой и документация** (`README`, `render.yaml`, `Dockerfile`, workflows, `docs/DEPLOY.md`, `ARCHITECTURE.md`, `AGENTS.md`, скриншоты) — принял агент каркаса приложения (`App.jsx`, `main.jsx`, `ErrorBoundary`).
  - **Лендинг (`landing.css`), 3D-модели (`models.js`), правая панель (`RightPanel.jsx` + `game-panel.css`)** — доведены своими же исполнителями после уточнения задач.
  - **Остановленные агенты подсказок/оверлеев** уже успели записать `TutorialCard`, `ToastHost`, `GameMenu`, `GameOverOverlay`, `IntroBanner` и стили; координатор проверил и интегрировал их в общий e2e-прогон.
- После завершения всех задач координатор сам выполнил финальную интеграцию: поправил стартовую камеру (обзор всей карты), добавил e2e-хук только для `?e2e=1`, написал `scripts/e2e.js`, обновил документацию, провёл визуальную проверку и подготовил репозиторий к публикации.

## 30 рабочих потоков

| № | Роль / зона | Артефакты | Статус |
| --- | --- | --- | --- |
| 1 | Координатор и техконтракт | `docs/CONTRACTS.md`, `docs/UI.md`, `docs/THREE.md`, интеграция, релиз | Готово |
| 2 | Баланс и конфигурация | `shared/config.js` | Готово |
| 3 | Карта и геометрия | `shared/map.js` | Готово |
| 4 | Энергосеть и потоки (аккумуляторы ×2, Dinic, тарифы) | `shared/power.js`, `tests/power.test.js` | Готово |
| 5 | Игровой движок (действия, таймеры, победа) | `shared/engine.js`, `tests/engine.test.js` | Готово |
| 6 | Боты (честная стратегия, 3 сложности) | `shared/ai.js`, `tests/ai.test.js`, `scripts/simulate.js` | Готово |
| 7 | Снапшоты и результаты | `shared/snapshot.js`, `tests/snapshot.test.js` | Готово |
| 8 | Симулятор баланса | `scripts/simulate.js` | Готово |
| 9 | Сервер: HTTP, API, статика, `ProfileStore` | `server/src/index.js`, `server/src/store.js` | Готово |
| 10 | Сервер: комнаты, матчи, протокол, тик 5 Гц | `server/src/rooms.js`, `server/src/protocol.js` | Готово |
| 11 | Серверные интеграционные тесты | `tests/server.test.js` | Готово |
| 12 | Клиент: Zustand-стор, профиль, формат | `client/src/lib/useGameStore.js`, `profile.js`, `format.js` | Готово |
| 13 | Клиент: Socket.IO-слой | `client/src/lib/socket.js` | Готово |
| 14 | Оффлайн-раннер и общие действия | `client/src/lib/offlineGame.js`, `gameActions.js` | Готово |
| 15 | Звук (WebAudio-синтез) | `client/src/lib/sound.js`, тесты в `tests/tutorial.test.js` | Готово |
| 16 | Туториал (динамическая цель) | `client/src/lib/tutorial.js`, `tests/tutorial.test.js` | Готово |
| 17 | Дизайн-система | `client/src/styles/tokens.css`, `base.css` | Готово |
| 18 | UI-примитивы | `Modal.jsx`, `Icon.jsx`, `Logo.jsx`, `modals.css` | Готово |
| 19 | Модалки правил и настроек; **принял лобби** | `RulesModal.jsx`, `SettingsModal.jsx`, `LobbyPage.jsx`, `components/lobby/*`, `lobby.css` | Готово (перераспределено → выполнено) |
| 20 | Тосты и уведомления | `ToastHost.jsx`, `game-feedback.css` | Готово |
| 21 | Лендинг (HeroArt, эпохи, лидерборд, профиль) | `LandingPage.jsx`, `components/landing/*`, `landing.css` | Готово |
| 22 | Лобби (исходный исполнитель; задача перераспределена) | `LobbyPage.jsx`, `components/lobby/*`, `lobby.css` | Перераспределено → выполнено (№ 19) |
| 23 | Каркас приложения; **принял деплой и документацию** | `main.jsx`, `App.jsx`, `ErrorBoundary.jsx`; `README.md`, `render.yaml`, `Dockerfile`, `.github/workflows/*`, `docs/DEPLOY.md`, `docs/ARCHITECTURE.md`, `docs/AGENTS.md` | Готово (перераспределено → выполнено) |
| 24 | Верхний HUD (TopBar, RaceBar, EventFeed) | `TopBar.jsx`, `RaceBar.jsx`, `EventFeed.jsx`, `game-top.css` | Готово |
| 25 | Билд-бар, баннер режима, тултип | `BuildBar.jsx`, `ModeBanner.jsx`, `HoverTooltip.jsx`, `game-build.css` | Готово |
| 26 | Правая панель (технологии, рынки, выбранный объект) | `RightPanel.jsx`, `components/game/panel/*`, `game-panel.css` | Готово |
| 27 | Подсказка-цель, меню матча | `TutorialCard.jsx`, `GameMenu.jsx` | Готово |
| 28 | Оверлей победы и интро | `GameOverOverlay.jsx`, `IntroBanner.jsx`, `game-over.css` | Готово |
| 29 | 3D-сцена: лид (`SceneManager`, `CameraController`) | `client/src/three/SceneManager.js`, `CameraController.js` | Готово |
| 30 | 3D-сцена: модули | `terrain.js`, `models.js`, `wires.js`, `labels.js`, `layout.js`, `materials.js` | Готово |

> Потоки 1–8 и 19/23/29–30 включают перераспределённые задачи; всего строк — 30, как и планировалось в начале проекта.

## Финальные проверки

| Проверка | Результат |
| --- | --- |
| `npm test` | **6 файлов, 187 тестов — все зелёные**: `engine` (89), `ai` (7), `power` (17), `snapshot` (23), `tutorial` (32), `server` (18 + инфраструктура). |
| `npm run build` | Успешно, Vite 8.4.6, 130 модулей; JS ~1,37 МБ (gzip ~383 КБ), CSS ~224 КБ (gzip ~45 КБ), шрифты локально. |
| `npm run e2e` | **50/50 проверок** в реальном Chrome (headless, SwiftShader): лендинг и модалки; оффлайн-матч (мини-станция → кабель к Новгороду → 2 аккумулятора → 40 кВт и $4,8/с → выбор → улучшение по `U` до 64 кВт → зум/панорама/Home → меню); онлайн-лобби (комната с 2 ботами, чат, готовность, старт, серверная стройка и кабель, выход из матча); финиш на сервере с целью $7 400 (оверлей победы, реванш, возврат в лобби, запись в лидерборд); мобильный лендинг 390×844 без переполнения. Ошибок в консоли — 0. |
| `node scripts/simulate.js --games 2` | 4 normal-бота: победа за **37:57** (эпохи: пар 02:34 → гидро 12:23 → атом 24:17 → плазма 33:58; все 4 города). Easy — ~42:10, hard — ~35:13. |
| Скриншоты | `docs/screenshots/`: `landing.png`, `landing-full.png`, `lobby.png`, `lobby-room.png`, `game.png`, `game-build.png`, `game-menu.png`, `game-over-e2e.png`, `mobile-landing.png` — сняты e2e-прогоном с production-сборки. |
| Production-сервер | `npm start` раздаёт `dist/`, `/api/health` отвечает, онлайн-матч и лидерборд работают (проверено e2e и серверными тестами). |
| GitHub Pages | Сборка с `VITE_BASE=/<repo>/` работает как офлайн-игра; серверная часть на Pages недоступна по определению. |

## Что осталось сделать вручную (вне кода)

1. Создать репозиторий GitHub и выполнить `git push` (ветка `main`).
2. Включить **Settings → Pages → Source: GitHub Actions** — workflow `pages.yml` опубликует офлайн-версию.
3. Для онлайна нажать **Deploy to Render** (Blueprint `render.yaml`, ссылка уже указывает на `zussuzgc-web/amperia-game`) или развернуть `Dockerfile` на любом VPS; при форке заменить `zussuzgc-web/amperia-game` на `<owner>/<repo>` в README/DEPLOY.
4. На free-плане Render диск эфемерный — для постоянного лидерборда подключить платный диск (блок в `render.yaml`) или внешнюю БД.
