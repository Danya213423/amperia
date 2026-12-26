# CODE_MAP — граф мода «Эпоха 2: Война ИИ»

Короткая карта: что за что отвечает и куда идти с типовой правкой. Читай этот файл вместо перечитывания исходников.

## Граф файлов

```
mods/ai-war/
├─ install.mjs ──► копирует src/* → client/src/mod/ai-war/*
│                 копирует shared/aiWar.js → shared/aiWar.js
│                 патчит shared/engine.js (7 мест, AI-WAR-PATCH)
│                 патчит shared/snapshot.js (2 места, AI-WAR-PATCH)
│                 добавляет import в client/src/main.jsx
│
├─ shared/aiWar.js  (общая логика, ESM, без DOM)
│   ├─ константы: AI_TERRITORY, ERA2_GOAL, AI_UNLOCK_ERA,
│   │             AI_STAGES[4], AA_LEVELS[5], AA_SPEED[3],
│   │             DRONE_LEVELS[5], MISSILE_TYPES[3],
│   │             AI_MAX_SERVERS=4, AI_MAX_AA=4, AI_MAX_MISSILES=3
│   ├─ initAiWarPlayer(player)        — создаёт player.ai
│   ├─ isAiTerritory(x,y)             — клетки 22..27 × 11..17
│   ├─ applyAiWarAction(state,player,action) — все новые действия
│   ├─ tickAiWar(state,dt,powers)     — стройка, экономика, дроны, ракеты, ПВО, боты
│   ├─ accrueAiWarIncome(...)         — доход ИИ + множитель города
│   └─ buildAiWarSnapshot(state,selfId) — компактный снапшот для клиента
│
├─ src/config.js   — MOD_ID, цвета, fmtMoney/fmtKw/fmtTime
├─ src/models.js   — createAiServerModel(stage), createAaTurretModel(level),
│                    createDroneModel(level), createMissileModel(kind),
│                    createTracerMesh(), createExplosionMesh(), disposeObject()
├─ src/world.js    — AiWarWorld: sync(aiWar), update(dt,time), clear(), dispose()
├─ src/ui.js       — createAiWarUi({onAction}): панель, окно Эпохи 2, update(snapshot)
└─ src/index.js    — точка входа: хуки SceneManager, клавиши, связь UI/мир
```

## Поток данных

```
shared/engine.js
  applyAction(state, playerId, action)
    ├─ applyAiWarAction(...)  → build_ai / upgrade_ai / build_aa / upgrade_aa /
    │                           set_aa_speed / upgrade_drone / launch_drone /
    │                           launch_missile / continue_era2
    └─ старые действия (build/wire/upgrade/demolish/research/buy_city)

  tickGame(state, dt)
    ├─ advancePlayerTimers(...)
    ├─ accruePlayerIncome(...)  → computePower → power.revenuePerSec
    │                             + accrueAiWarIncome(...) (доход ИИ)
    └─ tickAiWar(state, dt, powers)
         ├─ unlock ИИ при player.era >= 4
         ├─ таймеры серверов/кулдауны
         ├─ computeAiEconomy(player, power) → aiDemandKw, aiPoweredKw, aiIncomePerSec
         ├─ cityMultiplierFor(...) → саботаж дронов + ракетный удар
         ├─ дроны: полёт к цели, саботаж, события 'hit'
         ├─ ракеты: полёт, applyStrike, события 'boom'
         ├─ ПВО: стрельба по дронам/ракетам, события 'aa'/'boom'
         └─ боты в Эпохе 2: строят серверы, запускают дронов/ракеты

shared/snapshot.js
  buildSnapshot(state, selfId)
    └─ aiWar: buildAiWarSnapshot(state, selfId)
         { era2, goal, self:{...}, rivals:{...}, events:[...] }

client/src/mod/ai-war/index.js
  SceneManager.prototype._initScene  → attach
  SceneManager.prototype.updateState → _onSnapshot(snapshot)
       ├─ ui.update(snapshot)
       └─ world.sync(snapshot.aiWar)
  SceneManager.prototype._frame     → world.update(dt, time)
  SceneManager.prototype.dispose    → detach / dispose

client/src/mod/ai-war/ui.js
  кнопки → onAction(action) → sendGameAction(action)
    ├─ offline → applyOfflineAction → applyAction
    └─ online  → socket 'game:action' → applyAction
```

## Таблица «файл → за что отвечает → что трогает»

| Файл | Ответственность | Трогает в игре |
| --- | --- | --- |
| `shared/aiWar.js` | Вся логика ИИ-войны, константы, снапшот | `player.ai`, `state.aiWar`, `state.era2`, `state.goal` |
| `src/models.js` | 3D-модели и эффекты | ничего, только Three.js |
| `src/world.js` | Группа `ai-war` в `sm.world`, синхронизация и анимация | `sm.world` |
| `src/ui.js` | Панель слева сверху + окно Эпохи 2 | DOM (`#aiw-root`, `.aiw-era2`) |
| `src/index.js` | Хуки `SceneManager`, клавиши, `window.__amperiaMods['ai-war']` | прототип `SceneManager` |
| `install.mjs` | Установка/удаление/патчи | `client/src/main.jsx`, `shared/engine.js`, `shared/snapshot.js`, `shared/aiWar.js` |

## Что читается из игры (не редактируется)

| Файл игры | Что берём |
| --- | --- |
| `shared/config.js` | `BUILDINGS`, `CITIES`, `getGeneratorBaseOutput` |
| `shared/map.js` | `inBounds`, `isCityTile`, `isTerrainBuildable` |
| `shared/power.js` | `power.potentialKw`, `power.revenuePerSec` (через `player.power`) |
| `shared/engine.js` | `applyAction`, `tickGame`, `pushFeed` (патчим только помеченные места) |
| `shared/snapshot.js` | `buildSnapshot` (добавляем поле `aiWar`) |
| `client/src/three/layout.js` | `tileToWorld(x, y, lift)` |
| `client/src/three/SceneManager.js` | `_initScene`, `updateState`, `_frame`, `dispose` (обёртки) |
| `client/src/lib/gameActions.js` | `sendGameAction(action)` |

## Куда идти с типовой правкой

| Хочу… | Идти в… |
| --- | --- |
| Изменить цену/время/урон/HP/тариф | `shared/aiWar.js`, константы `AI_STAGES`, `AA_LEVELS`, `DRONE_LEVELS`, `MISSILE_TYPES` |
| Изменить границы территории ИИ | `shared/aiWar.js` → `AI_TERRITORY` (и проверь, что клетки свободны от городов/воды) |
| Добавить 5-ю стадию ИИ | `AI_STAGES` + ветка `createAiServerModel` в `src/models.js` |
| Добавить новый тип ракеты | `MISSILE_TYPES` + `createMissileModel` + кнопка в `src/ui.js` |
| Изменить внешний вид моделей | `src/models.js` |
| Изменить анимацию/эффекты | `src/world.js` → `update`, `_spawnTracer`, `_spawnExplosion` |
| Изменить HUD/окно Эпохи 2 | `src/ui.js` |
| Изменить условие открытия ИИ | `shared/aiWar.js` → `isAiUnlocked` (`player.era >= AI_UNLOCK_ERA`) |
| Изменить цель Эпохи 2 | `shared/aiWar.js` → `ERA2_GOAL` |
| Добавить новое действие | `applyAiWarAction` + `action*` + кнопка в `ui.js` |
| Поменять патчи игры | `install.mjs` → `PATCHES` |

## Отладка

```js
window.__amperiaMods['ai-war'].attached
window.__amperiaMods['ai-war'].state
window.__amperiaMods['ai-war'].preview()         // демо-модели всех стадий
window.__amperiaMods['ai-war'].releasePreview()
```

Проверка: `node mods/ai-war/tools/check.mjs` (порт 3147, временная папка данных, headless Chrome).
