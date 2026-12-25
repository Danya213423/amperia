# АМПЕРИЯ — технический контракт

Этот документ — единый источник правды для всех модулей. Если код и контракт расходятся, побеждает контракт (или контракт осознанно обновляется вместе с кодом).

## 1. Продукт

**АМПЕРИЯ** — динамичная сетевая игра-тайкун в жанре Turmoil: 2.5D-графика (Three.js), свободная камера, ручное строительство энергосети. Игроки развивают электрическую империю от мини-станции с аккумуляторами до плазменного реактора. Кто первым накопит **$1 000 000 наличными**, тот победил. Ориентировочная длительность матча — 30–40 минут.

- Платформа: веб (десктоп — основной, мобильный — адаптивная вёрстка лендинга/лобби).
- Язык интерфейса: русский.
- Стек: Node.js (>=20.19), Express 5, Socket.IO 4, React 19, Vite, Zustand, Three.js, Vitest.
- Пакетный менеджер: npm, один корневой `package.json`, ESM (`"type": "module"`).
- Вся игровая логика — в `shared/` и используется клиентом (оффлайн-режим), сервером (онлайн-режим) и тестами.

### Режимы
1. **Оффлайн / быстрая игра** — движок крутится в браузере, боты управляются `shared/ai.js`. Работает даже на статическом хостинге (GitHub Pages).
2. **Онлайн** — авторитетный сервер: лобби, комнаты, чат, серверный тик 5 Гц, снапшоты, профили и лидерборд. Клиент отправляет только действия.

### Ключевые правила
- Сетка `28×18`. Река — водные клетки, на них можно ставить только гидростанции. Выходы в города занимают фиксированные клетки, на них строить нельзя.
- Игрок ставит здания на клетки и вручную соединяет узлы кабелями (длина линии 1..16 клеток по манхэттену, стоимость = длина × $16).
- Сеть = связные компоненты графа «здания + купленные выходы», рёбра — кабели с пропускной способностью по уровню.
- В компоненте `G` готовых генераторов и `B` готовых аккумуляторов. Работает не более `min(B, 2G)` аккумуляторов; каждый даёт **×2** к мощности. Два аккумулятора на генератор → ×4 максимум. Топология подключения аккумуляторов внутри компонента не важна.
- Бонусы распределяются по генераторам с наибольшей базовой мощностью: сначала по 2 аккумулятора самому сильному, потом следующему и т.д. (если аккумуляторов нечётное число — последнему «достаётся» один, то есть ×2).
- Выходы в города имеют лимит пропускной способности (кВт) и тариф ($/кВт·ч). Доставленная в компонент мощность ограничена максимальным потоком от генераторов к выходам с учётом пропускной способности кабелей и выходов. Доход считается по выходам в порядке убывания тарифа (сначала заполняются более дорогие рынки), это точный инкрементальный max-flow.
- Доход: `revenuePerSec = Σ(поток в город × тариф города) × множитель пика`. 1 кВт при тарифе $0.12 без пика даёт $0.12/с. Пик спроса: последние 20 секунд каждого 90-секундного цикла множитель ×1.5.
- Постройка/улучшение занимают реальное время (см. `config.js`), прогресс идёт в `tickGame`. Во время строительства здание — узел сети, но не производит и не даёт бонус. Во время улучшения сохраняется текущий уровень/мощность.
- Снос здания удаляет и все подключённые к нему кабели; возврат — 50% от всех вложений (`invested`) округлённо. Города не сносятся. Прервать стройку/улучшение нельзя (кроме сноса).
- Исследование следующей эпохи: последовательное, требует выполнения условий по станциям текущей эпохи (см. `ERAS[].requires`) и платы. После исследования открываются здания новой эпохи и следующий город.
- Победа: первый игрок с `cash >= goal` в тике. Если таких несколько — побеждает игрок с наибольшим `cash` (при равенстве — кто раньше в списке игроков). После победы `status='finished'`, дальнейшие действия отклоняются.
- Игрок может быть помечен `abandoned = true` (вышел из онлайн-матча): его доход не начисляется, он не может победить и не попадает в итоговую таблицу. `tickGame` и `computePower` не должны падать из-за этого.

## 2. Файлы и владение

```
shared/config.js      — баланс, определено (не менять без баланс-агента)
shared/map.js         — карта и геометрия, определено
shared/power.js       — расчёт сети и дохода
shared/engine.js      — состояние, действия, тик
shared/ai.js          — бот
shared/snapshot.js    — снапшоты для клиента/сервера
server/src/index.js   — HTTP + Socket.IO + раздача dist
server/src/store.js   —JSON-хранилище профилей/лидерборда
server/src/rooms.js   — комнаты, матчи, тик сервера (может быть объединён с index.js)
client/src/...        — React-клиент, Three.js-сцена
scripts/simulate.js   — быстрый прогон матчей ботами для баланса
tests/                — Vitest
docs/                 — документация
```

## 3. `shared/config.js` (готово)

Экспортирует: `GAME_TITLE, GAME_TAGLINE, GOAL, START_CASH, TICK_RATE, TICK_MS, OFFLINE_TICK_MS, REFUND_RATE, MAX_LEVEL, LEVEL_MULT, MAX_BATTERIES_PER_GENERATOR, BATTERY_MULTIPLIER, MAX_BATTERY_FACTOR, PEAK_CYCLE, PEAK_DURATION, PEAK_MULTIPLIER, WIRE_MAX_LENGTH, WIRE_BUILD_COST_PER_TILE, PORTS, PLAYER_COLORS, BOT_PROFILES, ERAS, BUILDINGS, BUILDING_ORDER, GENERATOR_TYPES, CITIES, CITY_BY_ID, WIRE_LEVELS, MAX_WIRE_LEVEL`.

Хелперы: `getEra, getBuildingDef, getCityDef, getMaxLevel, getBuildingUpgradeCost(type, currentLevel), getBuildingUpgradeTime, getWireUpgradeCost(wireLevel, length), getWireUpgradeTime(wireLevel), getWireCapacity(wireLevel), getCityUpgradeCost(cityId, currentLevel), getCityUpgradeTime, getCityCapacity(cityId, level), getCityMaxLevel, cityNodeId(cityId), isCityNodeId(nodeId), cityIdFromNodeId(nodeId), getPeakInfo(elapsed), getGeneratorBaseOutput(type, level)`.

Структуры:
- `BUILDINGS[type]`: `{ key, name, shortName, category: 'generator'|'storage'|'grid', era, icon, description, baseOutput, buildCost, buildTime, upgradeCosts[], upgradeTimes[], waterOnly, maxLevel }`.
- `ERAS[i]`: `{ id, key, name, shortName, tagline, description, accent, researchCost, requires: null | [{ type, count, maxed }] }`.
- `CITIES[i]`: `{ id, name, subtitle, description, tariff, x, y, requiresEra, cost, capacities[5], upgradeCosts[4], upgradeTimes[4], accent, icon }`.
- `WIRE_LEVELS[i]`: `{ level, capacity, buildCostPerTile, upgradeCostPerTile, upgradeTime }`.
- `getPeakInfo(elapsed)` → `{ active, multiplier, secondsLeft, cycle, duration }`.

## 4. `shared/map.js` (готово)

Экспортирует: `COLS=28, ROWS=18, GRID, WATER_TILES, CITY_TILES, CITY_TILE_BY_KEY, tileKey(x,y), inBounds(x,y), isWaterTile(x,y), isCityTile(x,y), getCityAtTile(x,y), isTerrainBuildable(x,y, buildingType), getBuildableTiles(buildingType), manhattan(a,b), getWirePathTiles(a,b), getCityTile(cityId)`.

`getWirePathTiles(a, b)` — L-образная трасса: сначала горизонталь, затем вертикаль, включает обе конечные клетки и все промежуточные. Клиент рисует кабель по этой трассе.

## 5. `shared/power.js`

```js
export function computePower(player, elapsed = 0) -> PowerInfo
```

`PowerInfo`:
```js
{
  potentialKw,        // суммарная возможная мощность с учётом аккумуляторов
  deliveredKw,        // фактически проданная мощность (max flow)
  baseKw,             // сумма базовых мощностей готовых генераторов без аккумуляторов
  generatorCount, batteryCount,
  effectiveBatteries, totalBatteries,
  exitCapacityKw,     // суммарная пропускная способность купленных выходов
  baseRevenuePerSec,  // доход/с без пика
  peakMultiplier,     // 1 или 1.5
  revenuePerSec,      // доход/с с пиком
  deliveredByCity: { [cityId]: kw },
  components: [{
    id, nodeIds: [], generatorIds: [], batteryIds: [], exitIds: [],
    baseKw, potentialKw, capacityKw, deliveredKw,
    baseRevenuePerSec, revenuePerSec,
    effectiveBatteries, totalBatteries,
  }],
  warnings: [{ code, text }], // например WASTED_BATTERIES
}
```
Требования:
- Не мутирует `player`. Не падает на пустой сети (все нули, `components: []`).
- Узлы: все `player.buildings` (id = ключ) и купленные города (`exit:<cityId>`). Рёбра: все `player.wires` (a,b), если оба конца существуют. Пропускная способность ребра `getWireCapacity(wire.level)` (текущий уровень, даже во время улучшения).
- Генераторы с `level >= 1` дают `getGeneratorBaseOutput(type, level)`. Аккумуляторы с `level >= 1` считаются готовыми.
- Аккумуляторы: `effective = min(B, 2*G)`; сортировка генераторов по убыванию базовой мощности (при равенстве — по id), i-й генератор (с 0) получает 2 аккумулятора, если `2*i+2 <= effective`, иначе 1, если `2*i+1 <= effective`, иначе 0. Его мощность = `base * 2^batteries`. Если `B > 2*G`, добавить warning `{code:'WASTED_BATTERIES', text:'Лишние аккумуляторы не работают: ...'}`.
- Max-flow: супер-источник → генераторы (их усиленная мощность), кабели в обе стороны, выходы → супер-сток (ёмкость = `getCityCapacity(cityId, level)`). Сначала добавляем выходы с наибольшим тарифом, после каждого добавления донаращиваем поток; прирост потока × тариф выхода идёт в доход. Итог: `deliveredKw`, `baseRevenuePerSec`, `deliveredByCity`. `revenuePerSec = baseRevenuePerSec * getPeakInfo(elapsed).multiplier`.
- Компоненты связности считаются по всем узлам (включая изолированные). `id` компонента детерминированный, например `c0`, `c1`, ... в порядке отсортированных ключей узлов.
- Граф небольшой (< 100 узлов), можно писать простой Dinic/Edmonds-Karp.

## 6. `shared/engine.js`

```js
export function createGame({ players, goal = GOAL, seed = 1 }) -> GameState
export function createPlayerState(meta) -> PlayerState
export function applyAction(state, playerId, action) -> { ok: true, ... } | { ok: false, code, error }
export function tickGame(state, dt) -> state
export function getNode(player, nodeId) -> NodeInfo | null
export function getResearchStatus(player) -> ResearchStatus
export function getUpgradeQuote(player, id) -> UpgradeQuote | null
export function getDemolishQuote(player, id) -> { ok, refund, removedWires } | { ok:false, reason }
```

`meta` игрока: `{ id, name, company, color, isBot = false, difficulty = 'normal' }`.

### GameState
```js
{
  goal, seed, elapsed: 0, status: 'playing' | 'finished', winnerId: null, finishedAt: null,
  players: { [playerId]: PlayerState },   // порядок ключей = порядок входа
  feed: [{ id, t, playerId, kind, text }], // максимум 40 последних
  feedSeq: 1,
}
```

### PlayerState
```js
{
  id, name, company, color, isBot, difficulty,
  cash: START_CASH, totalEarned: 0, totalSpent: 0,
  era: 0, researched: [true, false, false, false, false],
  buildings: {
    // b1: { id, type, x, y, level, targetLevel, status: 'building'|'upgrading'|'ready',
    //       timer, timerTotal, invested }
  },
  wires: {
    // w1: { id, a, b, level, length, status, targetLevel, timer, timerTotal, invested }
  },
  cities: {
    // novgorod: { unlocked: true, level: 1, upgrading: null, invested: 0 },
    // svetlogorsk: { unlocked: false, level: 0, upgrading: null, invested: 0 },
    // upgrading: { toLevel, timer, timerTotal, cost } | null
  },
  nextBuildingId: 1, nextWireId: 1,
  incomePerSec: 0, baseIncomePerSec: 0, deliveredKw: 0, potentialKw: 0, exitCapacityKw: 0,
  peakIncomePerSec: 0, totalKwSold: 0,
  power: PowerInfo,
  stats: { builds: 0, upgrades: 0, wiresBuilt: 0, wireUpgrades: 0, cityUpgrades: 0,
           citiesBought: 0, demolitions: 0, research: 0 },
  abandoned: false,
}
```
ID зданий: `b1`, `b2`, ... (`nextBuildingId`), кабелей: `w1`, `w2`, ... (`nextWireId`). ID города-узла: `exit:<cityId>`.

### Действия `applyAction`
Все ошибки: `{ ok: false, code, error }`, где `error` — готовая русская строка для показа пользователю. Успех всегда содержит `ok: true, type`.

1. `{ type: 'build', building: 'mini', x, y }`
   - Проверки: игра не завершена; тип существует; эпоха `player.era >= def.era`; координаты в пределах; клетка не город и не занята другим зданием игрока; `isTerrainBuildable(x,y,building)`; хватает денег.
   - Списание `def.buildCost`; создаётся здание `level: 0, targetLevel: 1, status: 'building', timer: def.buildTime, timerTotal: def.buildTime, invested: cost`; `stats.builds++`.
   - Ответ: `{ ok: true, type: 'build', id }`.
2. `{ type: 'wire', a: nodeId, b: nodeId }`
   - Оба узла существуют (`getNode`), `a !== b`, такой пары ещё нет (в любом порядке), длина `1..WIRE_MAX_LENGTH`, у обоих есть свободные порты (без учёта нового кабеля), хватает денег.
   - Стоимость = `length * WIRE_BUILD_COST_PER_TILE`; `wires[id] = { id, a, b, level: 1, length, status: 'ready', targetLevel: 1, timer: 0, timerTotal: 0, invested: cost }`; `stats.wiresBuilt++`.
   - Ответ: `{ ok: true, type: 'wire', id }`.
3. `{ type: 'upgrade', id }`
   - `id` может быть id здания, id кабеля или `exit:<cityId>`.
   - Здание: только генераторы; нельзя во время `building`/`upgrading`; уровень < 5; деньги. Списание `getBuildingUpgradeCost(type, level)`, `status='upgrading'`, `targetLevel=level+1`, `timer/timerTotal = getBuildingUpgradeTime(type, level)`, `invested += cost`, `stats.upgrades++`.
   - Кабель: уровень < `MAX_WIRE_LEVEL`; не улучшается; деньги. Списание `getWireUpgradeCost(level, length)`, `status='upgrading'`, `targetLevel=level+1`, `timer=timerTotal=getWireUpgradeTime(level)`, `invested += cost`, `stats.wireUpgrades++`.
   - Город: куплен; не улучшается; уровень < 5; деньги. Списание `getCityUpgradeCost(cityId, level)`, `upgrading = { toLevel: level+1, timer, timerTotal, cost }`, `invested += cost`, `stats.cityUpgrades++`.
   - Ответ: `{ ok: true, type: 'upgrade', id, cost, timer }`.
4. `{ type: 'demolish', id }`
   - Город → ошибка `CITY_CANNOT_DEMOLISH`.
   - Здание: удалить все инцидентные кабели (каждый возвращает `round(invested*REFUND_RATE)`), затем здание; `stats.demolitions++`.
   - Кабель: вернуть `round(invested*REFUND_RATE)`, удалить.
   - Возврат зачисляется в `cash`. Ответ: `{ ok: true, type: 'demolish', id, refund, removedWires: [ids] }`.
5. `{ type: 'research' }`
   - Следующая эпоха `player.era + 1`; если её нет → ошибка «Все эпохи уже открыты».
   - Проверить `requires`: `count` — количество зданий типа (в любом статусе, кроме снесённых), `maxed` — количество зданий с `level >= 5`. Если не выполнено → ошибка с перечислением, чего не хватает. Затем деньги ≥ `researchCost`.
   - Списать, `player.era = next`, `researched[next] = true`, `stats.research++`, добавить feed `kind:'research'`.
   - Ответ: `{ ok: true, type: 'research', era: next, cost }`.
6. `{ type: 'buy_city', city: cityId }`
   - Город существует, ещё не куплен, `player.era >= requiresEra`, деньги ≥ `cost`. Списать, `cities[cityId] = { unlocked: true, level: 1, upgrading: null, invested: def.cost }`, `stats.citiesBought++`, feed `kind:'city'`.
   - Ответ: `{ ok: true, type: 'buy_city', city: cityId, nodeId: 'exit:' + cityId, cost }`.

Во всех списаниях увеличивать `player.totalSpent`. При успешных действиях, кроме обычной постройки/кабеля, при необходимости писать в `state.feed` (см. `pushFeed`). `pushFeed` можно экспортировать: `pushFeed(state, { playerId, kind, text })`.

### `tickGame(state, dt)`
- Если `status !== 'playing'` или `dt <= 0` — вернуть state без изменений.
- `elapsed += dt`.
- Если начался пик спроса (по `getPeakInfo`), добавить глобальную запись feed `kind:'peak'`, `text:'Пик спроса! Тариф ×1.5 на 20 секунд'`, `playerId: null`.
- Для каждого не-abandoned игрока:
  - Уменьшить таймеры зданий (`status !== 'ready'`), кабелей, городов (`upgrading`). По достижении нуля завершить: здание — `level = targetLevel`, `status='ready'`, `timer=0`; при достижении V уровня генератора — feed `kind:'max'`; кабель — `level=targetLevel`, `status='ready'`, `timer=0`; город — `level=upgrading.toLevel`, `upgrading=null`.
  - `power = computePower(player, state.elapsed)`; записать `incomePerSec`, `baseIncomePerSec`, `deliveredKw`, `potentialKw`, `exitCapacityKw`, `peakIncomePerSec = max(...)`, начислить доход `incomePerSec * dt` в `cash` и `totalEarned`, `totalKwSold += deliveredKw * dt`.
- Проверить победителей среди не-abandoned: `cash >= goal`. Если есть — выбрать с максимальным `cash` (при равенстве — первого в `Object.values(state.players)`), установить `status='finished'`, `winnerId`, `finishedAt = elapsed`, feed `kind:'win'`, текст `«{name}» зарабатывает $1 000 000 и побеждает!` (сумму брать из goal).
- Вернуть state.

### `getNode(player, nodeId)`
Возвращает `null` или:
```js
// здание
{ kind: 'building', id, tile: {x,y}, data: building, def, portsTotal, portsUsed }
// выход в город (купленный)
{ kind: 'exit', id: 'exit:novgorod', cityId, tile: {x,y}, data: cityState, def: cityDef, portsTotal, portsUsed }
```
`portsTotal`: генератор 4, аккумулятор 2, трансформатор 16, выход 8. `portsUsed` — число инцидентных кабелей.

### `getResearchStatus(player)`
```js
{
  nextEra: number | null,
  nextEraDef: object | null,
  maxed: boolean,               // все эпохи открыты
  requirements: [{ type, name, needCount, haveCount, needMaxed, haveMaxed, countDone, maxedDone, done }],
  requirementsMet: boolean,
  cost: number,
  canAfford: boolean,
  canResearch: boolean,         // maxed=false && requirementsMet && canAfford
}
```

### `getUpgradeQuote(player, id)`
Для здания/кабеля/города (`exit:`): `{ ok: true, cost, time, currentLevel, targetLevel }`; если нельзя — `{ ok: false, reason: 'NOT_FOUND'|'MAX_LEVEL'|'BUSY'|'NOT_UPGRADABLE', cost: null, time: null, currentLevel?, targetLevel? }`. Для города во время улучшения вернуть `ok:false, reason:'BUSY'` и `targetLevel` из `upgrading`.

`getDemolishQuote(player, id)`: для здания/кабеля `{ok:true, refund, removedWires}`; для города `{ok:false, reason:'CITY'}`; иначе `{ok:false, reason:'NOT_FOUND'}`.

## 7. `shared/snapshot.js`

```js
export function summarizePlayer(player) // { id, name, company, color, isBot, difficulty, cash, incomePerSec, era, deliveredKw, potentialKw, totalEarned, buildingsCount, citiesCount, generatorCount, abandoned }
export function buildStandings(state) // массив summarizePlayer, отсортирован по cash desc (без abandoned), при равенстве — по id
export function buildResults(state)   // для finished: [{ placement, ...summarizePlayer, stats, won }]
export function buildSnapshot(state, selfId, opts = {}) -> {
  goal, elapsed, status, winnerId, finishedAt,
  peak: getPeakInfo(elapsed),
  self: PlayerState,             // полный объект (JSON-сериализуемый, без _ai)
  standings: [...],              // живые позиции
  feed: [...],
  results: null | [...],         // если finished
  serverTime: opts.serverTime ?? Date.now(),
}
```
Перед возвратом `self` нужно убедиться, что в нём нет несериализуемых/скрытых полей (используйте клон или кладите память бота в `_ai` и вырезайте). `buildStandings` не включает abandoned; если `self` abandoned — это забота сервера.

## 8. `shared/ai.js`

```js
export function createBotMemory(player, state) -> object
export function botTick(state, playerId, dt) -> void   // вызывает applyAction, мутирует state
```
- Бот играет честно: только `applyAction` и не чаще, чем позволяет `thinkInterval` (easy > normal > hard), с задержкой между действиями.
- Стратегия: строит трансформатор-хаб, подключает его к Новгороду, строит генераторы по слотам, к каждому 2 аккумулятора, улучшает линии/города/станции, покупает новые города по мере открытия эпох, исследует эпохи, доходит до плазмы и $1M.
- Бот обязан корректно завершать матч и не «зависать» при нехватке денег (копить и повторять попытку), при занятых клетках (искать свободные) и при исчерпании портов.
- `state.players[playerId]._ai` — внутренняя память (не должна попадать в снапшоты).
- Цель баланса: normal-боты заканчивают матч за 28–42 минуты игрового времени; hard — быстрее, easy — медленнее.

## 9. Сервер (`server/`)

### HTTP
- `GET /api/health` → `{ ok: true, service: 'amperia', rooms, players, online, uptime, version }`.
- `GET /api/leaderboard` → `{ updatedAt, leaders: [{ rank, playerId, name, company, color, wins, games, bestTimeSec, bestCash, totalEarned }] }` (только профили с `games > 0`, до 20, сортировка: wins desc, bestTimeSec asc (null в конце), totalEarned desc).
- `GET /api/profile/:playerId` → профиль или 404 `{ error }`. Профиль: `{ playerId, name, company, color, createdAt, updatedAt, games, wins, bestTimeSec, bestCash, totalEarned }`.
- `POST /api/profile` `{ playerId, name, company, color }` → создать/обновить имя/компанию/цвет, вернуть профиль.
- Статика: `express.static('dist')`; для остальных GET (не `/api`, не `/socket.io`) отдавать `dist/index.html`, если файл существует. Если `dist` нет — JSON-подсказка на `/`.
- Порт: `process.env.PORT || 3001`. `DATA_DIR` (по умолчанию `server/data`).
- CORS: если задан `CLIENT_ORIGIN` — разрешить его, иначе same-origin + localhost dev.

### Socket.IO — клиент → сервер (все с ack-колбэком `(response) => void`, ответ `{ ok: true, ... } | { ok: false, error }`)
- `profile:hello` `{ playerId, name, company, color }` → регистрирует/обновляет профиль, привязывает сокет; если игрок уже был в комнате (переподключение) — возвращает `{ ok:true, profile, room, game: snapshot|null, screen: 'lobby'|'game' }` и сервер повторно отправляет `game:start` (снапшот) или `room:state`. Иначе `{ ok:true, profile, room:null, game:null }`.
- `lobby:list` → `{ ok:true, rooms }`.
- `room:create` `{ name, botCount = 0, botDifficulty = 'normal' }` → создаёт комнату (maxPlayers 4), добавляет создателя хостом, ботов; ack `{ ok:true, room }`, всем рассылается `room:state` участникам и `lobby:rooms` всем.
- `room:join` `{ roomId }` → если комната существует, `status === 'waiting'`, есть место (люди + боты < 4) и игрок ещё не в другой комнате → добавить; ack `{ ok:true, room }`.
- `room:leave` → выйти из комнаты (в игре — пометить `abandoned`, если людей не осталось — удалить комнату; в лобби — удалить участника; хост передаётся следующему человеку). ack `{ ok:true }`.
- `room:update` `{ botCount, botDifficulty }` (только хост, только `waiting`) → изменить ботов (0..(4 - людей)), сложность `easy|normal|hard`. ack `{ ok:true, room }`.
- `room:setReady` `{ ready }` → только `waiting`; ack `{ ok:true }`.
- `room:start` (только хост; все люди `ready === true`; в комнате хотя бы 1 человек) → создать `GameState` через `createGame`, `room.status='playing'`, `room.game = state`, очистить готовность, запустить серверный тик; каждому человеку отправить `game:start` со снапшотом (roomId, mode:'online'). ack `{ ok:true }`.
- `room:rematch` (только хост, `status === 'ended'` или `'playing'`? только `ended`) → создать новый `GameState` с теми же людьми и ботами, новый seed; `status='playing'`; отправить `game:start`. ack `{ ok:true }`.
- `room:backToLobby` → если `status==='ended'`: сбросить `status='waiting'`, `game=null`, все `ready=false`; разослать `room:state`. Если игра ещё идёт — игрок выходит из матча (как `room:leave`). ack `{ ok:true }`.
- `room:chat` `{ text }` → только участник комнаты; обрезать/очистить (1..200 символов); добавить `{ id, playerId, name, color, text, ts, system:false }` в `room.messages` (хранить последние 60); broadcast `room:chat` участникам. ack `{ ok:true }`.
- `game:action` `{ action }` → только участник в статусе `playing`; `applyAction(room.game, playerId, action)`; ack = результат действия. Если действие успешно и матч завершилось — сервер сам завершит матч в ближайшем тике; дополнительно можно сразу разослать финальные снапшоты.
- `lobby:ping` (необязательно) → `{ ok:true, ts }`.

### Socket.IO — сервер → клиент
- `lobby:rooms` — массив сводок комнат: `{ id, name, hostName, status, humans, bots, total, maxPlayers, botDifficulty, createdAt }`.
- `room:state` — полный объект комнаты для участника:
```js
{
  id, name, hostId, status: 'waiting'|'playing'|'ended', maxPlayers: 4,
  settings: { botCount, botDifficulty },
  members: [{ playerId, name, company, color, isBot, isHost, ready, online, isSelf? no }],
  messages: [{ id, playerId, name, color, text, ts, system }],
  createdAt, gameId,
}
```
- `room:chat` — одно сообщение.
- `game:start` — `{ roomId, seed, ...snapshot }` (снапшот из `buildSnapshot(state, playerId, {serverTime})`).
- `game:snapshot` — `{ roomId, ...snapshot }` каждые 200 мс во время матча (и финальный после завершения).
- `game:finished` — `{ roomId, winnerId, results }` (дублирует финальный снапшот; можно не использовать, если хватает `game:snapshot.status === 'finished'`).
- `server:error` / `toast` `{ message }` — необязательные уведомления.
- `lobby:stats` `{ online, rooms }` — можно периодически рассылать.

### Серверный игровой цикл
- Один `setInterval` на сервер (100–200 мс) обходит комнаты со статусом `playing`: `tickGame(state, dt)`, `botTick` для ботов, рассылает `game:snapshot` людям с `online`.
- При завершении матча: `room.status='ended'`, один раз записать результаты в `ProfileStore` (для людей; победителю `wins+1`, `bestTimeSec`; всем `games+1`, `bestCash`, `totalEarned`, обновить имя/компанию/цвет), разослать финальный снапшот, `lobby:rooms`.
- Тайминги: `dt` = реальное прошедшее время (performance.now), разумно ограничить (0.05..0.5 с). 
- Комнаты и матчи — в памяти процесса; профили — в JSON (`DATA_DIR/store.json`, атомарная запись через tmp+rename, дебаунс ~1 c и запись при завершении матча / SIGINT / SIGTERM).
- Валидация входных данных: имена 2–18 символов (обрезать, убрать управляющие символы), компания 2–22, цвет только из `PLAYER_COLORS` (или допустимый hex), текст чата ≤ 200, действия проверяет движок. Лимит комнат — 100, чат не чаще 1 сообщения в 0.5 с.
- Экспортировать `createAppServer({ dataDir, port })` или подобную фабрику, чтобы тесты могли запускать сервер на случайном порту; `server/src/index.js` запускает сервер при прямом вызове (`import.meta.url`).

## 10. Клиент: общие контракты

### Алиасы
- `@` → `client/src`; `@shared` → `shared`. Настроить в `vite.config.js` и `vitest.config.js` (или общем `vite.config.js` с `test`).
- `vite.config.js`: `root: 'client'`, `publicDir: 'public'` (путь относительно root: `client/public`), `build.outDir: '../dist'`, `emptyOutDir: true`, `base: process.env.VITE_BASE || '/'`, proxy `/api` и `/socket.io` (ws: true) на `http://localhost:3001`.

### `client/src/lib/profile.js`
- `loadProfile()` / `saveProfile(profile)`: localStorage ключ `amperia_profile_v1`; поля `{ playerId, name, company, color }`; `playerId` — UUID (crypto.randomUUID с fallback).
- `PLAYER_COLORS` брать из `@shared/config`.
- `DEFAULT_PROFILE`: имя «Игрок» + случайный номер, компания «Вольт-Компани», первый цвет.
- `randomCompanyName()`, `sanitizeProfileInput()`.

### `client/src/lib/useGameStore.js` (Zustand)
Состояние:
```js
{
  screen: 'landing' | 'lobby' | 'game',
  profile,                  // см. выше
  connection: { online: false, connecting: true, error: null, onlineCount: 0 },
  rooms: [],                // сводки комнат
  room: null,               // полный объект текущей комнаты или null
  game: null,               // snapshot (см. shared/snapshot.js) + { roomId?, mode?, local? }
  gameMode: null | 'online' | 'offline',
  gameMeta: { roomId, mode, startedAt, playersCount, difficulty } | null,
  leaders: [],              // лидерборд
  toasts: [],
  settings: { sound: true, volume: 0.7, quality: 'high', showHints: true, cameraShake: false },
  modal: null,              // 'rules' | 'settings' | null (глобальные модалки)
}
```
Действия (стабильные имена):
`setScreen(screen)`, `updateProfile(partial)` (сохраняет в localStorage), `setConnection(partial)`, `setRooms(rooms)`, `setRoom(room)`, `setGame(snapshot, meta)`, `clearGame()`, `setGameMode(mode)`, `setLeaders(leaders)`, `addToast({ type='info'|'success'|'error'|'warning', title?, message, ttl=3500 })`, `dismissToast(id)`, `updateSettings(partial)` (сохраняет в localStorage `amperia_settings_v1`), `setModal(modal)`, `goLobby()`, `goLanding()`.
- Тосты автоматически удаляются по таймеру (можно в `addToast` через setTimeout или в `ToastHost`).
- `setScreen` не должен ломать текущую комнату/игру; выход из комнаты — через `leaveRoom()` из `socket.js` или `gameActions.js`.

### `client/src/lib/socket.js`
- Создаёт singleton `io({ autoConnect: false, transports: ['websocket','polling'], reconnection: true })`. URL: `import.meta.env.VITE_SERVER_URL || window.location.origin` (в dev — same-origin через Vite proxy; если `VITE_SERVER_URL` пуст и `window.location.port === '5173'` — тоже same-origin).
- `initSocket(getProfile)` — подключает сокет и навешивает обработчики; вызывается один раз из `App`.
- `getSocket()` — вернуть сокет.
- `emitAck(event, payload)` → Promise с ответом ack (с таймаутом 8 с; reject `{ message }` при ошибке).
- Обработчики событий: `lobby:rooms` → `setRooms`; `room:state` → `setRoom` (и `screen='lobby'`, если сейчас не игра); `room:chat` → добавить сообщение в `room.messages`; `game:start` → `setRoom` не трогаем, `setGame(snapshot, {mode:'online', roomId})`, `setScreen('game')`, `setGameMode('online')`; `game:snapshot` → `setGame(snapshot, meta)`; `connect` → `setConnection({online:true})`, отправить `profile:hello`; при ответе с `room` и `screen === 'lobby'` → `setRoom(room)`, `setScreen('lobby')`; если `screen === 'game'` и есть `game` — `setGame`; `disconnect` → `setConnection({online:false})`; `connect_error` → `{online:false, connecting:false, error:'Сервер недоступен'}`. 
- `joinRoom(roomId)`, `createRoom({name,botCount,botDifficulty})`, `leaveRoom()`, `updateRoom(settings)`, `setReady(ready)`, `startRoom()`, `rematchRoom()`, `backToLobby()`, `sendChat(text)`, `refreshRooms()`, `refreshLeaders()`, `fetchLeaders()` — обёртки над `emitAck` + обновление стора; ошибки показывать через `addToast` (или пробрасывать, чтобы UI показал).
- События `game:start` / `game:snapshot` используются и для переподключения.

### `client/src/lib/offlineGame.js`
- `startOfflineGame({ botCount = 3, difficulty = 'normal', playerProfile })` — создаёт `createGame` с игроком + ботами (`BOT_PROFILES`, `isBot: true`, difficulty), запускает интервал (`OFFLINE_TICK_MS = 100`), на каждом шаге `tickGame(state, dt)` + `botTick` для ботов, каждые ~100–200 мс `buildSnapshot(state, selfId)` → `setGame(snapshot, { mode:'offline', startedAt: Date.now(), difficulty })`, `setGameMode('offline')`, `setScreen('game')`.
- `restartOfflineGame()` — реванш с теми же настройками.
- `stopOfflineGame()` — очистить интервал.
- `applyOfflineAction(action)` → `{ok,...}` из `applyAction`; при успехе сразу пушить свежий снапшот; UI-ошибки показывает вызывающий код.
- `getLocalSelfId()`.

### `client/src/lib/gameActions.js`
- `sendGameAction(action)` → Promise<result>. Для offline вызывает `applyOfflineAction`; для online — `emitAck('game:action', { action })`. При `!result.ok` показывает toast с `result.error` (если `showToast !== false`), возвращает результат.
- `exitGameToMenu()` — online: `emitAck('room:leave')` + `clearGame` + `setRoom(null)` + `setScreen('landing'|'lobby')`? Для оверлея завершения используйте `backToLobby()`; для меню «Покинуть матч» — `leaveMatch()` (online `room:leave`, offline `stopOfflineGame`, затем `game=null`, `screen='landing'`).
- `requestRematch()` — online `rematchRoom()`, offline `restartOfflineGame()`.

### `client/src/lib/format.js`
- `formatMoney(n, { compact=false } = {})`: `$1 000 000` (неразрывные пробелы), для compact — `$1,0 млн`, `$250 тыс.`
- `formatMoneyShort`, `formatKw(n)` → `1 250 кВт`, `12,4 тыс. кВт` (при ≥ 10000 можно компактно), `formatRate(n)` → `$12,4/с`, `formatTime(sec)` → `MM:SS`, `formatTariff(t)` → `$0,12/кВт·ч`, `formatLevel(level)` → `I…V` (римские), `formatPercent`, `plural(n, ['секунда','секунды','секунд'])`, `formatDuration`.
- Все числа — русская локаль (`ru-RU`), но без лишних дробных знаков.

### `client/src/lib/sound.js`
- WebAudio-синтез без внешних файлов. `initSound()`, `playSound(name)`, `setSoundEnabled(bool)`, `setSoundVolume(0..1)`.
- Имена: `click`, `hover`, `place`, `wire`, `upgrade`, `demolish`, `research`, `cash`, `error`, `win`, `lose`, `peak`, `join`, `start`. Ошибки аудио глушить. Не запускать AudioContext до первого пользовательского жеста.

### `client/src/lib/tutorial.js`
- `getGoalHint(self, snapshot)` → `{ title, text, steps: [{ text, done }], tone }` — динамическая подсказка-цель: первый генератор, подключение к Новгороду, аккумуляторы, улучшение, исследование эпохи, следующий город, погоня за миллионом. Используется `TutorialCard`.

### UI-состояние игры (в `GamePage`, не в Zustand)
- `tool`: `null | 'mini' | 'battery' | ... | 'wire' | 'demolish'` (активный инструмент из BuildBar).
- `selectedId`: `null | 'b1' | 'w1' | 'exit:novgorod'` (выделенный объект; в режиме `select`).
- `wireSourceId`: `null | nodeId` (первый выбранный узел в режиме кабеля).
- `hoverInfo`: `{ title, subtitle, x, y, tone } | null`.
- `panelTab`: `'tech' | 'cities'` для правой панели, когда ничего не выбрано.
- `intro`: показывать короткую плашку «В БОЙ!» 1.2 с после старта (локальный таймер).

Сцена (`SceneManager`) создаётся один раз в `GamePage` и получает:
```js
new SceneManager(containerEl, {
  onTileClick(x, y),            // клик ЛКМ по земле в режиме стройки (или просто по карте)
  onNodeClick(nodeId),          // клик по зданию/выходу (в любом режиме)
  onWireClick(wireId),          // клик по кабелю (режим выбора/сноса)
  onGroundClick(),              // клик по пустой земле (режим выбора)
  onHover(info | null),         // { title, subtitle, detail, tone, clientX, clientY } — для тултипа
  onInvalid(text),              // например клик по занятой клетке/воде в режиме стройки
});
```
Методы:
`updateState(snapshot)` — синхронизировать сцену с `snapshot.self` (здания, кабели, города, прогресс, выделение, поток энергии, камера не сбрасывается).
`setInteraction({ tool, selectedId, wireSourceId })` — режим взаимодействия и подсветка.
`focusNode(nodeId)` / `focusTile(x, y)` — плавно навести камеру.
`resize()`, `dispose()`, `setQuality('low'|'high')`.
- Сцена сама слушает события canvas: ЛКМ, ПКМ-перетаскивание (панорама), колесо (зум), контекстное меню preventDefault, touch (по возможности). Клавиатуру (Esc, 1–9, C, X, Delete, U) обрабатывает `GamePage`.
- Камера: перспективная, изометрический взгляд сверху-сбоку, старт — центр карты; ПКМ + перетаскивание — панорама с ограничением по границам карты; колесо — плавный зум (ограничен); Q/E — поворот на 45° (опционально); камера «привязана к центру» при старте/сбросе (клавиша Home или кнопка).
- 3D-сцена должна выглядеть дорого: стилизованный диорамный остров, река, здания с анимациями (дым, пар, вода, плазма, пульсация), ночь/день или тёплый вечерний свет, тени, свечение, частицы энергии на кабелях, голограммы стройки, подсветка клеток, выделение, тултипы.

## 11. Дизайн-система (CSS)

Файлы: `client/src/styles/tokens.css` (переменные), `base.css` (reset, типографика, кнопки, инпуты, бейджи, скроллбары, утилиты), далее по страницам: `landing.css`, `lobby.css`, `game.css` (+ при необходимости `overlays.css`). Не использовать Tailwind. Только CSS-переменные из `tokens.css`.

Палитра (тёмная индустриальная, янтарный акцент; **никакого indigo/violet**):
```
--bg-0:#080C0E; --bg-1:#0D1417; --bg-2:#121C20; --bg-3:#172429;
--panel: rgba(15, 23, 27, .88); --panel-solid:#10191D; --panel-raised:#162228;
--line: rgba(255,255,255,.08); --line-strong: rgba(255,255,255,.15);
--text:#F4F0E6; --text-muted:#A3AEB2; --text-dim:#6B787D;
--amber:#FFC43D; --amber-strong:#FFAD1F; --amber-soft:#FFE3A1; --amber-dim: rgba(255,196,61,.13);
--orange:#FF7A45; --cyan:#57D3E0; --green:#63D68B; --red:#FF6B5E;
```
- Шрифты: `'Unbounded Variable', 'Unbounded', sans-serif` — заголовки/логотип/крупные цифры; `'Manrope Variable', 'Manrope', sans-serif` — тело. Подключение в `main.jsx`: `@fontsource-variable/unbounded` и `@fontsource-variable/manrope` (проверить точные имена пакетов после установки; если variable-пакетов нет — `@fontsource/unbounded`/`@fontsource/manrope` с нужными весами).
- Радиусы: 8 / 14 / 22 / pill. Сетка отступов 4/8 px.
- Кнопки: `.btn` + `.btn--primary` (янтарная заливка, тёмный текст), `.btn--secondary` (прозрачная со светлой рамкой), `.btn--ghost`, `.btn--danger`; размеры `.btn--lg`, `.btn--sm`, `.btn--block`, `.btn--icon`. Состояния `:hover`, `:active`, `:focus-visible`, `:disabled`.
- Поля: `.input`, `.select`, `.textarea`; чипы `.chip`; бейджи `.badge`, `.badge--amber`, `.badge--green`, `.badge--red`, `.badge--muted`.
- Утилиты: `.panel` (фон/бордер/радиус/тень), `.glass`, `.eyebrow` (ALL CAPS, letter-spacing 0.16em, 11–12px), `.scroll-thin`.
- Адаптив: брейкпоинты 1280, 1024, 768, 520. Игровой экран оптимизирован под 1280×720 и выше; на узких экранах панели складываются/уменьшаются, сцена занимает весь экран.
- Уважать `prefers-reduced-motion`.
- В интерфейсе не должно быть «AI-слопа»: без эмодзи-иконок в качестве основной графики (использовать SVG-иконки/геометрию), без фиолетовых градиентов, без дефолтных системных шрифтов, без воды.

## 12. Проверка качества

- `npm run build` — без ошибок.
- `npm test` — зелёные тесты движка, власти, снапшотов, сервера.
- `npm run simulate` — боты доигрывают до $1M, печатает время/эпохи; цель 28–42 мин (normal).
- Онлайн-матч на локальном сервере: создать комнату, добавить ботов, старт, действия, победа, реванш, лидерборд.
- Оффлайн-матч: быстрый старт, боты, победа, реванш.
- Визуал: скриншоты лендинга, лобби, игры (старт, середина, победа) на 1440×900 и 1280×720; отсутствие обрезанных панелей и ошибок в консоли.
