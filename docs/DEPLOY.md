# Развёртывание «АМПЕРИИ»

Игра состоит из двух частей, которые можно хостить по-разному:

| Что | Где работает | Что нужно |
| --- | --- | --- |
| **Полная версия** (онлайн-лобби, комнаты, лидерборд) | Node.js-сервер (`server/src/index.js`) | Node 22.12+, команда `npm start`, `dist/` рядом |
| **Только оффлайн-режим** (локальный движок + боты в браузере) | Любой статический хостинг, в т.ч. GitHub Pages | содержимое `dist/`, собранное с нужным `VITE_BASE` |

---

## 1. Локальный запуск

### Требования

- Node.js **22.12+** (рекомендуется 22 LTS, 24 или 26). В `package.json` указано `engines.node >= 20.19`: этого достаточно для Vite 8, но тестовый раннер Vitest 5 требует Node `^22.12 || ^24 || >=26`, поэтому для разработки и CI используется 22.12+.
- npm 10+ (идёт в комплекте с Node 22).

### Режим разработки

```bash
npm install
npm run dev
```

`concurrently` поднимает два процесса:

- **сервер** — `node --watch server/src/index.js` на `http://localhost:3001`;
- **клиент** — Vite на `http://localhost:5173` (порт фиксирован, `strictPort: true`).

Vite проксирует `/api` и `/socket.io` (включая WebSocket) на `http://localhost:3001`, поэтому открывать нужно **http://localhost:5173**. Если сервер работает на другом адресе, задайте `VITE_API_TARGET` (см. `vite.config.js`) или `VITE_SERVER_URL` для клиента.

Первый запуск создаёт профиль игрока в `localStorage` браузера и файл `server/data/store.json` на сервере (каталог создаётся автоматически при первой записи).

### Production-сборка локально

```bash
npm run build     # клиент → dist/
npm start         # сервер на http://localhost:3001 раздаёт dist/ и Socket.IO
```

Открыть **http://localhost:3001**. Без собранного `dist/` сервер на `/` вернёт JSON-подсказку выполнить `npm run build`.

Полезные переменные для локального запуска:

```bash
# Linux/macOS
PORT=8080 DATA_DIR=./var/amperia npm start

# PowerShell
$env:PORT=8080; $env:DATA_DIR="./var/amperia"; npm start
```

### Проверка

```bash
curl -s http://localhost:3001/api/health
```

Ожидаемый ответ (числа зависят от текущего состояния):

```json
{
  "ok": true,
  "service": "amperia",
  "rooms": 0,
  "players": 1,
  "online": 1,
  "uptime": 12,
  "version": "1.0.0"
}
```

Другие эндпоинты: `GET /api/leaderboard`, `GET /api/profile/:playerId`.

---

## 2. Переменные окружения

### Сервер

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `PORT` | `3001` | Порт HTTP + Socket.IO. На Render/Railway/Fly задаётся платформой автоматически. |
| `DATA_DIR` | `server/data` | Каталог файла `store.json` (профили и лидерборд). При первом сохранении создаётся автоматически. |
| `CLIENT_ORIGIN` | не задано | Список origin'ов клиента через запятую (например, `https://game.example.com`). Нужен, только если клиент и сервер живут на разных доменах. Если не задан — разрешены same-origin и localhost/127.0.0.1 (dev). |
| `NODE_ENV` | — | На логику не влияет; платформы обычно выставляют `production` сами. |

### Клиент (этап сборки Vite)

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `VITE_SERVER_URL` | пусто (same-origin) | Абсолютный URL сервера, если клиент раздаётся отдельно от него (например, `https://amperia-api.example.com`). Для WebSocket нужен `https://` при HTTPS-странице. |
| `VITE_BASE` | `/` | Базовый путь сборки (прописывается в `vite.config.js` как `base`). Нужен для GitHub Pages: `/<имя-репозитория>/`. |
| `VITE_STATIC_ONLY` | не задано | `1` — статическая сборка без сервера: клиент не открывает Socket.IO и сразу показывает офлайн-режим (так собирается GitHub Pages в `pages.yml`). Удобно для любого статического хостинга (Netlify, Vercel static, S3). |

Секретов и обязательных ключей нет. Не коммитьте `.env` и `.env.local` — они в `.gitignore`.

---

## 3. Render (Blueprint, бесплатный web service)

В репозитории лежит [`render.yaml`](../render.yaml): Render сам создаст web service `amperia` с командами:

- **build**: `npm ci && npm run build`
- **start**: `npm start`
- **health check**: `/api/health`
- **окружение**: `NODE_VERSION=22.12.0`, `DATA_DIR=/opt/render/project/src/data`
- **план**: `free`, регион `frankfurt`

### Через Blueprint в панели Render

1. Запушьте репозиторий на GitHub (или GitLab/Bitbucket).
2. В [Render Dashboard](https://dashboard.render.com/) нажмите **New → Blueprint** и выберите репозиторий. Render найдёт `render.yaml` в корне.
3. Подтвердите создание сервиса и дождитесь окончания сборки. Адрес вида `https://amperia-xxxx.onrender.com` появится в панели.

### Кнопка Deploy to Render

Репозиторий проекта: [`zussuzgc-web/amperia-game`](https://github.com/zussuzgc-web/amperia-game). Кнопка ниже уже указывает на него — можно использовать в README или открыть в браузере:

```html
<a href="https://render.com/deploy?repo=https://github.com/zussuzgc-web/amperia-game">
  <img src="https://render.com/images/deploy-to-render-button.svg" alt="Deploy to Render" height="32">
</a>
```

> Для форка или другого репозитория замените `zussuzgc-web/amperia-game` на `<owner>/<repo>`.

### Что важно знать о free-плане Render

- **Эфемерный диск.** Файловая система сбрасывается при каждом деплое, перезапуске и после засыпания сервиса. `store.json` (профили, победы, лидерборд) будет теряться. Для демо и тестов это приемлемо; для постоянного хранения включите платный диск (закомментированный блок `disk` в `render.yaml`, доступен только на платных инстансах) или подключите внешнюю БД (в текущей версии не реализовано).
- **Засыпание.** Бесплатный web service засыпает после ~15 минут без HTTP-трафика; первый запрос после сна «холодный» и может занять до минуты. Активные Socket.IO-соединения не считаются трафиком для health-check.
- **Лимит часов.** Бесплатные инстансы имеют месячный лимит часов (750 ч на аккаунт на момент написания); условия Render могут меняться — сверяйтесь с актуальными тарифами.
- **Один инстанс.** Комнаты и матчи хранятся в памяти процесса, поэтому масштабирование на несколько инстансов без внешнего состояния (sticky sessions + общее хранилище) не поддерживается.
- **Деплой с диском** занимает чуть больше времени и может сопровождаться коротким перерывом в обслуживании.

---

## 4. Docker

В репозитории есть многоступенчатый [`Dockerfile`](../Dockerfile) (`node:22-alpine`):

1. **build** — `npm ci` и `npm run build` (Vite собирает `dist/`).
2. **runtime** — только production-зависимости (`npm ci --omit=dev`), `server/`, `shared/`, `dist/`, непривилегированный пользователь `node`, том `/app/data`, `HEALTHCHECK` на `/api/health`, `EXPOSE 3001`.

```bash
docker build -t amperia .
docker run -d --name amperia -p 3001:3001 -v amperia-data:/app/data amperia
```

Открыть `http://localhost:3001`, проверить `http://localhost:3001/api/health`.

- Каталог данных внутри образа — `/app/data` (`DATA_DIR=/app/data`); том `amperia-data` сохраняет `store.json` между перезапусками и обновлениями контейнера.
- Порт внутри образа фиксирован на `3001`; для публикации на другом внешнем порту меняйте только левую часть `-p` (или задайте `PORT`, но тогда обновите проброс и health check).
- Обновление: `docker build -t amperia . && docker run ...` заново (том можно переиспользовать).
- `docker build` в этом окружении не запускался (Docker недоступен), файл проверен статически. Если у вас есть Docker — убедитесь, что сборка проходит, и сообщите, если нет.

### Fly.io / Railway / другие PaaS

Готовых конфигураций для них в репозитории нет, но приложение переносится без изменений:

- **Команда сборки:** `npm ci && npm run build`
- **Команда запуска:** `npm start`
- **Node:** 22.12+
- **Порт:** слушайте `PORT`, который передаёт платформа (сервер уже читает `process.env.PORT`).
- **Переменные:** `DATA_DIR` — путь к постоянному тому (например, `/data`), `NODE_VERSION=22.12.0` (если платформа не выбирает Node сама).
- **Постоянный том:** обязателен для сохранения профилей; без него поведение как на free-плане Render.
- **WebSocket:** платформы с поддержкой WebSocket работают «из коробки»; на Fly.io не отключайте HTTP/2 для сокета без необходимости — Socket.IO сам использует `wss://` на том же домене.

Для Fly.io в `fly.toml` достаточно `internal_port = 3001`, `force_https = true` и `[mounts]` с томом, смонтированным в `/data` (тогда `DATA_DIR=/data`). Для Railway задайте те же команды и подключите Volume, указав его путь в `DATA_DIR`.

### Свой VPS (systemd + nginx)

```bash
# один раз
git clone <repo-url> /opt/amperia && cd /opt/amperia
npm ci && npm run build
mkdir -p /var/lib/amperia
```

`/etc/systemd/system/amperia.service`:

```ini
[Unit]
Description=Amperia game server
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/amperia
ExecStart=/usr/bin/node server/src/index.js
Environment=NODE_ENV=production
Environment=PORT=3001
Environment=DATA_DIR=/var/lib/amperia
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now amperia
curl -s http://127.0.0.1:3001/api/health
```

`/etc/nginx/sites-available/amperia` (WebSocket + HTTPS через certbot):

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    server_name example.com;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/amperia /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d example.com
```

Обновление на VPS: `git pull && npm ci && npm run build && sudo systemctl restart amperia`. Каталог `/var/lib/amperia` (файл `store.json`) при этом сохраняется; делайте его резервные копии.

---

## 5. GitHub Pages (только оффлайн-режим)

Workflow [`.github/workflows/pages.yml`](../.github/workflows/pages.yml) собирает статический клиент с `VITE_BASE=/${{ github.event.repository.name }}/` и `VITE_STATIC_ONLY=1` и публикует `dist/` на GitHub Pages при пуше в `main` или `master` либо вручную (`workflow_dispatch`). Если ваша основная ветка называется иначе, добавьте её в `on.push.branches`. CI ([`ci.yml`](../.github/workflows/ci.yml)) также запускается на push в `main`/`master` и на pull request.

Порядок включения:

1. Запушьте репозиторий на GitHub.
2. **Settings → Pages → Build and deployment → Source:** выберите **GitHub Actions**.
3. Убедитесь, что workflow «Deploy offline build to GitHub Pages» имеет права `pages: write` и `id-token: write` (они уже прописаны в файле).
4. Сделайте пуш в `main` или `master` (или запустите workflow вручную). Сайт откроется по адресу `https://zussuzgc-web.github.io/amperia-game/` (для форка — `https://<owner>.github.io/<repo>/`). Для этого репозитория Pages и workflow уже настроены.

Ограничения Pages-версии:

- **Работает только оффлайн-режим:** движок, боты, звук, туториал и 3D-сцена выполняются в браузере, профиль и настройки хранятся в `localStorage`. Workflow собирает клиент с `VITE_STATIC_ONLY=1` и `VITE_BASE=/${{ github.event.repository.name }}/`.
- **Нет сервера:** онлайн-лобби, комнаты и общий лидерборд недоступны. В статической сборке клиент вообще не открывает Socket.IO и не стучится в `/api/*` — на лендинге сразу показывается «Офлайн-режим», в лобби — баннер с предложением быстрой игры с ботами. Ошибок в консоли нет.
- **Имя репозитория = базовый путь.** Если репозиторий называется `Amperia`, а не `amperia-game`, путь будет `/Amperia/`; workflow подставляет имя репозитория автоматически. Для пользовательского сайта `<owner>.github.io` или кастомного домена `VITE_BASE` должен быть `/` — тогда поправьте `env` в workflow. Также помогает включить в настройках Pages «Enforce HTTPS».
- **Приватные репозитории** требуют платного тарифа GitHub для Pages.
- Локальная проверка Pages-сборки: `VITE_STATIC_ONLY=1 VITE_BASE=/amperia-game/ npm run build` и `VITE_BASE=/amperia-game/ npm run preview` → `http://localhost:4173/amperia-game/` (на Windows PowerShell: `$env:VITE_STATIC_ONLY="1"; $env:VITE_BASE="/amperia-game/"; npm run build; $env:VITE_STATIC_ONLY=$null; npm run preview`). Онлайн-функции в этом режиме тоже не работают.

---

## 6. Обновление и эксплуатация

- **Код:** пуш в основную ветку (`main`/`master`) → CI (`npm ci`, `npm test`, `npm run build`) → Render автоматически передеплоит сервис (`autoDeploy: true`), GitHub Pages пересоберёт статику.
- **Зависимости:** после изменения `package.json` обновите `package-lock.json` (`npm install`) и коммитьте оба файла — `npm ci` в CI/Docker/Render требует синхронный lock-файл.
- **Данные:** единственный файл состояния — `DATA_DIR/store.json`. Резервная копия — копия этого файла (запись атомарная: `tmp` + `rename`). При завершении матча и по `SIGINT`/`SIGTERM` сервер сам сбрасывает данные на диск.
- **Комнаты и матчи** живут в памяти: перезапуск/редеплой обрывает активные матчи и чаты, профили и лидерборд сохраняются (если диск постоянный).
- **Логи:** stdout процесса (`[amperia] …`); на Render, Railway, Fly и в Docker смотрите логи сервиса/контейнера.
- **Мониторинг:** `GET /api/health` — единственный health-check; `online` показывает число подключённых сокетов, `rooms` — число комнат, `players` — число профилей в хранилище.

---

## 7. Действующий сервер на KVM

Онлайн-сервер игры развёрнут на отдельной KVM-машине и доступен по адресу **http://77.90.52.175:3000** (порт `3000` был свободен; nginx на 80/443 и остальные сервисы хоста не изменялись).

| Параметр | Значение |
| --- | --- |
| ОС | Ubuntu 22.04.5 LTS, x86_64 |
| Порт | `3000` (HTTP + Socket.IO, same-origin, CORS не требуется) |
| Runtime | Node.js `v22.12.0` в `/opt/amperia/node` (скачан с nodejs.org, SHA-256 сверен) |
| Приложение | `/opt/amperia/app`: `dist/` (собранный клиент), `server/`, `shared/`, только production-зависимости `express` + `socket.io` |
| Данные | `/opt/amperia/data/store.json` (владелец — системный пользователь `amperia`) |
| Сервис | systemd `amperia-game.service` (`User=amperia`, `Restart=always`, автозапуск включён) |
| Health-check | `curl http://127.0.0.1:3000/api/health` или `http://77.90.52.175:3000/api/health` |

Сервис изолирован от остальных приложений на хосте: собственный каталог `/opt/amperia`, собственный пользователь `amperia`, собственный systemd-юнит и порт. Nginx, firewall (UFW выключен, INPUT ACCEPT) и чужие процессы не трогались.

### Обновление приложения на KVM

Сборка и деплой выполняются с машины разработчика (нужны `npm`, `tar`, PuTTY `pscp`/`plink` или обычный `scp`/`ssh`):

1. Собрать клиент: `npm run build` (получится `dist/`).
2. Собрать компактный рантайм-бандл: `dist/`, `server/` (без `server/data`), `shared/`, минимальный `package.json` с `"type": "module"` и зависимостями `express` + `socket.io`, а также `node_modules` с production-зависимостями (`npm install --omit=dev --ignore-scripts --no-audit --no-fund`). Упаковать в `amperia-app.tar.gz`.
3. Загрузить архив на хост (например, `pscp amperia-app.tar.gz root@77.90.52.175:/tmp/`).
4. На хосте: распаковать в `/opt/amperia/app`, выставить владельца `amperia:amperia`, перезапустить сервис:

```bash
rm -rf /opt/amperia/app && mkdir -p /opt/amperia/app
tar -xzf /tmp/amperia-app.tar.gz -C /opt/amperia/app
rm -f /tmp/amperia-app.tar.gz
chown -R amperia:amperia /opt/amperia/app /opt/amperia/data
chmod -R u+rwX,go+rX,go-w /opt/amperia/app
systemctl restart amperia-game
systemctl is-active amperia-game
curl -fsS http://127.0.0.1:3000/api/health
```

### Полезные команды на хосте

```bash
systemctl status amperia-game --no-pager   # состояние
journalctl -u amperia-game -n 100 --no-pager # логи
systemctl restart amperia-game              # перезапуск (активные матчи сбросятся, профили сохранятся)
systemctl stop amperia-game                 # остановить только игру
ss -ltnp | grep ':3000 '                    # проверить порт
```

Профили и лидерборд лежат в `/opt/amperia/data/store.json` и переживают перезапуск сервиса. При обновлении, меняющем формат данных, делайте резервную копию этого файла.

---

## 8. Ограничения и типичные проблемы

| Симптом | Причина / решение |
| --- | --- |
| На `/` JSON «Клиент ещё не собран…» | Не выполнен `npm run build` (нет `dist/`). Соберите клиент и перезапустите сервер. |
| В dev на 5173 «Сервер недоступен» | Не запущен `npm run dev:server` или порт 3001 занят. Проверьте `http://localhost:3001/api/health`. |
| `npm ci` падает с ошибкой lock-файла | `package.json` и `package-lock.json` разошлись — выполните `npm install` и закоммитьте lock. |
| На Pages белый экран / 404 на ассеты | Неверный `VITE_BASE`: он должен совпадать с именем репозитория (со слешами). |
| На Pages не работает лобби | Так и задумано: Pages — только оффлайн-режим. Нужен сервер (Render/Docker/VPS) и `VITE_SERVER_URL` при отдельном хостинге клиента. |
| После редеплоя на Render пропал лидерборд | Эфемерный диск free-плана. Подключите платный диск (блок `disk` в `render.yaml`) или внешнее хранилище. |
| Первый заход на Render долгий | Сервис спал после простоя; холодный старт до ~1 минуты. |
| Онлайн-клиент на другом домене не подключается | Задайте `CLIENT_ORIGIN=https://ваш-клиент` на сервере и `VITE_SERVER_URL=https://ваш-сервер` при сборке клиента. |
| Матч «замер» после перезапуска сервера | Активные комнаты хранятся в памяти; перезапуск их очищает. Игроки вернутся в лобби после переподключения. |
