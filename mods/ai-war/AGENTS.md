# AGENTS.md — как нейросети подрубить мод «Эпоха 2: Война ИИ»

Короткая инструкция для ИИ-помощника. Сначала прочитай `CODE_MAP.md` — там граф файлов и потоков, чтобы не перечитывать исходники игры целиком.

## 1. Установка (одна команда)

Из корня игры (где `package.json` с `"name": "amperia"`):

```bash
node mods/ai-war/install.mjs
npm run build
npm start
```

Если мод лежит не внутри игры — `node mods/ai-war/install.mjs --root "D:\путь\к\игре"`.

Установщик:
- копирует `mods/ai-war/src/*` → `client/src/mod/ai-war/*`;
- копирует `mods/ai-war/shared/aiWar.js` → `shared/aiWar.js`;
- вставляет помеченные блоки `AI-WAR-PATCH` в `shared/engine.js` и `shared/snapshot.js`;
- добавляет одну строку импорта в `client/src/main.jsx`.

Повторный запуск безопасен. Проверка: `node mods/ai-war/install.mjs --check`.

## 2. Проверка

```bash
npm test                              # 203 теста игры, должны быть зелёными
node mods/ai-war/tools/check.mjs      # браузерная проверка мода (headless Chrome)
```

Ожидаемый вывод `check.mjs`: `ATTACH: true`, `DEMO: {"servers":5,"aa":3,"drones":1,"missiles":1,...}`, `CONSOLE ERRORS: нет`, код выхода 0. Скриншоты — `mods/ai-war/tools/shots/`.

## 3. Что где менять

| Задача | Файл |
| --- | --- |
| Цены, время, урон, HP, тарифы, территория | `mods/ai-war/shared/aiWar.js` (константы вверху) |
| Логика действий (`build_ai`, `upgrade_ai`, `build_aa`, `upgrade_aa`, `set_aa_speed`, `upgrade_drone`, `launch_drone`, `launch_missile`, `continue_era2`) | `mods/ai-war/shared/aiWar.js` |
| Тик войны: стройка, дроны, ракеты, ПВО, саботаж, боты | `mods/ai-war/shared/aiWar.js` → `tickAiWar` |
| Снапшот для клиента | `mods/ai-war/shared/aiWar.js` → `buildAiWarSnapshot` |
| 3D-модели | `mods/ai-war/src/models.js` |
| 3D-мир и анимации | `mods/ai-war/src/world.js` |
| HUD-панель и окно Эпохи 2 | `mods/ai-war/src/ui.js` |
| Хуки SceneManager, клавиши, связь | `mods/ai-war/src/index.js` |
| Патчи игры | `mods/ai-war/install.mjs` |

После правок в `mods/ai-war/` обязательно:
1. `node mods/ai-war/install.mjs` (перекопирует файлы и проверит патчи);
2. `npm run build`;
3. перезапустить сервер;
4. `node mods/ai-war/tools/check.mjs`.

## 4. Правила

- **Не трогай** `server/`, `shared/config.js`, `shared/power.js`, `shared/ai.js`, `client/src/three/*` — мод работает через патчи `engine.js`/`snapshot.js` и хуки `SceneManager`.
- Не удаляй строки с `AI-WAR-PATCH` в `shared/engine.js` и `shared/snapshot.js` — на них завязан `install.mjs --uninstall`.
- Если правишь `shared/aiWar.js` в игре — правь и `mods/ai-war/shared/aiWar.js`, иначе переустановка перезапишет изменения.
- Не деплой ничего на внешние серверы. Всё локально.
- После изменений в `shared/aiWar.js` прогоняй `npm test` — старые 203 теста не должны падать.

## 5. Откат

```bash
node mods/ai-war/install.mjs --uninstall
npm run build
```

Удаляет `client/src/mod/ai-war`, `shared/aiWar.js`, строку импорта из `main.jsx` и все блоки `AI-WAR-PATCH` из `engine.js`/`snapshot.js`.

## 6. Отладка в браузере

В консоли:

```js
window.__amperiaMods['ai-war'].attached          // привязан ли мод к сцене
window.__amperiaMods['ai-war'].state             // последний aiWar-снапшот
window.__amperiaMods['ai-war'].preview()         // показать демо-модели всех стадий (для скриншотов)
window.__amperiaMods['ai-war'].releasePreview()  // вернуть реальный снапшот
```

Если панель не появилась — проверьте, что игрок дошёл до Плазменной эры (5-я эпоха). Территория ИИ — клетки `x=22..27, y=11..17` (правый нижний угол основного поля).

## Обязательное правило: сначала Graphify, потом чтение файлов

Перед любым чтением файлов проекта (Read, grep, поиск по исходникам) **всегда** сначала используй локальный граф связей в `graphify-out/`:

- `graphify query "вопрос"` — найти нужные узлы и связи;
- `graphify outline <файл>` — список символов с номерами строк;
- `graphify def <имя>` / `graphify callers <имя>` / `graphify callees <имя>` — где определено / кто вызывает;
- `graphify path A B` / `graphify explain X` — путь и объяснение узла;
- `graphify-out/graph.json`, `graphify-out/GRAPH_REPORT.md` — готовые данные графа.

Не читай большие файлы целиком без необходимости: сначала запроси связи/символы через graphify, затем читай только нужные строки. После существенных изменений кода обновляй граф: `graphify update . --force` (или пересобери через `graphify-out/.graphify_python`).
