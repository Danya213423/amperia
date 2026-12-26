# CODE MAP — «Зелёный архипелаг» (карта связей файлов)

Короткая карта для ИИ-агентов и людей: **что от чего зависит, что где менять и какие файлы игры читаются/затрагиваются**.
Цель — не перечитывать весь мод целиком ради одной правки.

## 1. Граф импортов мода

```
main.jsx (игра, +1 строка импорта)
  └─> client/src/mod/green-archipelago/index.js   (тот же код, что mods/green-archipelago/src/index.js)
        ├─> config.js ............................ константы (слоты, размеры, ключи localStorage)
        ├─> greenGround.js ....................... текстура газона (canvas 2D) → THREE.CanvasTexture
        │     └─ @shared/map.js, @shared/config.js (игра, только чтение)
        ├─> environment.js ....................... свет/туман/стол/тени, перекраска террейна, декор, аура слота
        │     └─ ./config.js, @/three/terrain.js (TERRAIN_LOOK), @/three/materials.js, three
        ├─> slots.js ............................. класс NeighborPlots: острова соседей (террейн, здания, города, ЛЭП, таблички)
        │     ├─ ./greenGround.js, ./environment.js, ./config.js
        │     └─ @/three/terrain.js, @/three/models.js, @/three/wires.js, @/three/layout.js, @/three/materials.js, @shared/config.js, three
        ├─> camera.js ............................ CameraAssistant: границы панорамы, зум, fit(); computePanBounds/computeFit/centersForTargets
        │     ├─ ./config.js
        │     └─ @/three/CameraController.js (CAMERA_DEFAULTS)
        ├─> ui.js ................................ док «Поля соседей» + клик по .rv-card
        │     └─ ./slots.js (safeColor, shortRivalName)
        └─ @/three/SceneManager.js (игра) ........ импортируется ТОЛЬКО чтобы обернуть методы прототипа
```

Обратных зависимостей нет: `config` и `greenGround` ничего не знают о моде; `environment` не знает о `slots`;
`slots` использует `environment` и `greenGround`; `index.js` — единственная точка сборки.

## 2. Файл → зона ответственности → что трогает в сцене игры

| Файл (строка = ~размер) | Экспорт | Ответственность | Что меняет в `SceneManager` / DOM |
| --- | --- | --- | --- |
| `src/config.js` (2 КБ) | `NEIGHBOR_SLOTS`, `SLOT_RIGHT/LEFT/NEAR`, `ISLAND_HALF_X/Z`, `STORAGE_AUTOFIT`, `MOD_ID`, `MOD_VERSION`, `TABLE_TINT`, `DEFAULT_ACCENT` | все константы; слоты: right `x=31.4`, left `x=−31.4`, near `z=21.3` | — |
| `src/greenGround.js` (15 КБ) | `paintGreenTop`, `createGreenTopTexture`, `isWaterCell` | рисует газон 100 px/клетку: подушки, покос, травинки, цветы, площади городов, берега, русло | `terrain-top` mesh: `material.map` заменяется на `ga-terrain-top` (старая текстура сохраняется в `mesh.userData`) |
| `src/environment.js` (27 КБ) | `tuneTerrainLook`, `applyAtmosphere`, `greenifyTerrain`, `decorateMainTerrain`, `stripToIsland`, `createSlotAura`, `tuneMainScene`, `updateMainLife`, `restoreMainScene` | патч `TERRAIN_LOOK` (листва/бортик), туман/свет/стол/тени, перекраска верхней карты и шейдера воды (`vXZ = wp.xz` → `position.xz`), декор (светлячки/пыльца/бабочки), аура слота | `terrain.group`, `scene.fog/background`, `renderer.toneMappingExposure`, `scene.getObjectByName('terrain-table'/'table')`, тени солнца, `scene` clear color |
| `src/slots.js` (23 КБ) | `NeighborPlots`, `safeColor`, `shortRivalName` | на каждого соперника: террейн `createTerrain` → `stripToIsland` → `greenifyTerrain`, города `createCityMesh`, здания `createBuildingMesh`, кабели `WireLayer`, табличка, аура; `sync(snapshot)` / `tick(time, dt)` / `setQuality(q)` / `dispose()` | добавляет `Group('ga-archipelago')` в `sm.world` (дочерние: `ga-slot-<key>`, `ga-slot-aura`, `ga-wires`, `ga-labels`) |
| `src/camera.js` (12 КБ) | `CameraAssistant`, `computeFit`, `computePanBounds`, `centersForTargets` | **полностью заменяет** `cam.update` (та же логика сглаживания, что в `CameraController.update`, но clamp по расширенным границам архипелага — без вызова оригинала, иначе target дёргается между старым и новым clamp); оборачивает `cam._clampTarget`; колесо в capture-фазе → зум до 190; `fit(['main'])`, `fit(['main', ...slots])`, `fit([slotKey])`; поля под HUD `marginX 0.62 / marginY 0.78` | `sm.cam` (CameraController) |
| `src/ui.js` (9 КБ) | `createNeighborDock` → `{update,setVisible,toast,destroy,element}` | стили `.ga-*`, док внизу слева (`⌂ Моё поле`, `◎ Обзор` + чипы), клик по `.rv-card` через `cardOrder` | `document.head` (`#ga-style`), `document.body` (`.ga-dock`, `.ga-toast`, класс `ga-active`) |
| `src/index.js` (18 КБ) | `modInstance` (default) | `hookSceneManager()` (обёртки прототипа), класс `GreenArchipelagoMod`: `_pollScene/_attach/_detach/_tick/_onSnapshot/_refreshDock/select/cycle/_bindGlobalKeys/_exposeDebug/debugState/dispose` | см. поток ниже; `window.__amperiaMods['green-archipelago']` |

## 3. Поток выполнения (кто кого зовёт)

```
import mod (первая строка main.jsx)
  └─ hookSceneManager(): патчит SceneManager.prototype.{_initScene, updateState, _frame, setQuality, dispose}
  └─ new GreenArchipelagoMod(): tuneTerrainLook(), клавиши V/Tab/0, setInterval(_pollScene, 250), __amperiaMods

new SceneManager() (GamePage)
  └─ _initScene → создан terrain/world/cam → перехват: createdScenes.push(sm); mod._attach(sm)
        ├─ greenifyTerrain(sm.terrain) + tuneMainScene(sm)            [environment]
        ├─ new NeighborPlots({world: sm.world, quality})               [slots]
        ├─ new CameraAssistant(...).ensureInstalled()                  [camera]
        ├─ createNeighborDock({onSelect: mod.select})                  [ui]
        └─ _onSnapshot(sm, последний снапшот, если уже был)

sm.updateState(snapshot) (каждые ~100 мс)
  └─ mod._onSnapshot(sm, snapshot)
        ├─ plots.sync(snapshot) → {rivals, cardOrder};  читает snapshot.standings + snapshot.empires[playerId]
        ├─ если набор слотов изменился и autofit: activeTarget='main', camera.fit(['main'])  (камера на нашем поле)
        └─ dock.setVisible(...), dock.update({rivals, cardOrder, activeTarget})

sm._frame(now) (каждый кадр)
  └─ mod._tick(sm, now): plots.tick(time, dt) + updateMainLife(life, time, dt)

sm.setQuality(q) → plots.setQuality(q)        sm.dispose() → mod._detach() (до оригинала)

Клик: чип дока / .rv-card / клавиша V → mod.select(target|'main'|'all') или cycle()
  └─ camera.fit(['main']) | camera.fit([slotKey]) | camera.fit(['main', ...slotKeys]); dock.update({activeTarget})
```

`window.__amperiaMods['green-archipelago']`: `attached`, `scene`, `state`, `select(target)`, `fitAll()`, `version`, `_mod`.
`state` = `{attached, activeTarget, autofit, rivals:[{id,name,color,slotKey}], slots:[{key,rivalId,buildings,cities,wires}]}`.

## 4. Что читает/затрагивает мод в файлах игры

| Файл игры | Как используется | Меняется? |
| --- | --- | --- |
| `client/src/main.jsx` | строка импорта мода добавляется **первой** установщиком | да, 1 строка (снимается `--uninstall`) |
| `client/src/three/SceneManager.js` | импорт класса; обёртка методов **прототипа** в памяти (`_initScene`, `updateState`, `_frame`, `setQuality`, `dispose`); читаются `sm.terrain`, `sm.world`, `sm.cam`, `sm.quality`, `sm._time`, `sm._lastSnapshot` | нет |
| `client/src/three/CameraController.js` | `CAMERA_DEFAULTS` (yaw/elevation/fov/min/max distance); **замена** `cam.update` (логика скопирована из оригинала, clamp расширен) и обёртка `cam._clampTarget`, поля `target/desiredTarget/desiredDistance/yaw/desiredYaw/distance/distanceLambda/targetLambda/yawLambda/viewW/viewH/_enabled/dom/_groundPointAt/_apply/_updateHeldKeys/_dragging` | нет |
| `client/src/three/terrain.js` | `TERRAIN_LOOK` (патчится в памяти), `createTerrain(scene,{quality})` для островов соседей; имена объектов `terrain-top`, `terrain-water`, `terrain-table` | нет |
| `client/src/three/models.js` | `createBuildingMesh(type, level, opts)`, `createCityMesh(city, opts)` | нет |
| `client/src/three/wires.js` | `new WireLayer(group)` → `.sync`, `.update(t,dt)`, `.dispose`; читает `.group` | нет |
| `client/src/three/layout.js` | `tileToWorld(x, y, h, target)` | нет |
| `client/src/three/materials.js` | `SCENE_COLORS`, `createGlowTexture`, `disposeObject`, `seededRandom` | нет |
| `shared/map.js`, `shared/config.js` | `COLS`, `ROWS`, `WATER_TILES`, `CITIES`, `BUILDINGS` | нет |
| `shared/snapshot.js` (через данные) | формат `snapshot.standings[i]` = `{id,name,company,color}`; `snapshot.empires[id]` = `{buildings, cities, wires}` | нет |
| `server/**`, `shared/engine.js|ai.js|power.js` | **не используются вообще** — мод чисто клиентский | нет |

## 5. Куда идти с типовыми правками

| Задача | Файл(ы) |
| --- | --- |
| изменить цвета/рисунок травы, цветы, берега, площади | `src/greenGround.js` (`paintGreenTop`) |
| поменять слоты (позиции/количество/подписи), зазоры | `src/config.js` (`NEIGHBOR_SLOTS`) + `src/camera.js` (`centersForTargets`) |
| свет, туман, фон, стол, декор, аура, бабочки/светлячки | `src/environment.js` (`applyAtmosphere`, `decorateMainTerrain`, `createSlotAura`, `tuneMainScene`, `updateMainLife`) |
| состав/вид участка соседа, здания, города, ЛЭП, табличка | `src/slots.js` (`NeighborPlots._buildSlot/_syncBuildings/_syncCities/_syncWires`) |
| поведение камеры, поля под HUD, зум, fit | `src/camera.js` (`computeFit`, `_onWheel`, `fit`) |
| док, чипы, тосты, клики по карточкам | `src/ui.js` |
| автоперелёт, клавиши, жизненный цикл, отладочный API | `src/index.js` |
| инструкция для агента друга / установка / проверка | `AGENTS.md`, `install.mjs`, `tools/check.mjs` |

## 6. Проверка после правок

```bash
# 1) переустановить копию мода в игру (атомарно перезаписывает client/src/mod/green-archipelago)
node mods/green-archipelago/install.mjs
# 2) пересобрать клиент
npm run build
# 3) авто-проверка в headless Chrome (локальный сервер :3147, временный DATA_DIR, ~1.5 мин)
node mods/green-archipelago/tools/check.mjs
# 4) тесты игры не должны измениться (мод не трогает server/ и shared/)
npm test
```

Ожидаемый вывод `check.mjs`: `attached: true`, три соседа на слотах `right/left/near`, `cities: 4`, растущие `buildings`/`wires`,
`CAM desiredDistance after wheel-out: 190.00`, `CONSOLE ERRORS: нет`, плюс 4 скриншота в `tools/shots/`.
