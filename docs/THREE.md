# 3D-сцена АМПЕРИИ — контракт модулей

Сцена — стилизованная диорама на тёмном столе: парящий «остров» 28×18 клеток, река, четыре города-выхода, здания и ЛЭП. Вся графика процедурная (Three.js r188, без внешних моделей и текстур), поэтому она работает офлайн и на GitHub Pages.

## Координаты и базовые файлы (готовы)

- `client/src/three/layout.js`: `TILE=1`, `tileToWorld(x,y,height,target)` → `THREE.Vector3` (центр клетки; `y` — вверх), `tileToXZ`, `worldToTile`, `groundPointToTile(point)`, `BOARD_BOUNDS`, `BOARD_W=28`, `BOARD_D=18`, `BOARD_H=1.4`, `WIRE_POLE_HEIGHT=1.35`, `WIRE_SAG=0.16`, `boardCenter()`, `tileDistance()`.
- Верх поля — плоскость `y=0`. Сетка: `x=0..27` → мировой X `-13.5..13.5`; `y=0..17` → мировой Z `-8.5..8.5`. Камера смотрит с юго-востока (`+X,+Z`) на центр.
- `client/src/three/materials.js`: `SCENE_COLORS` (единая палитра), `toColor`, `createGlowTexture(color,size)` (кэш, `userData.shared=true`), `hexToRgba`, `createCanvasTexture(w,h,draw)`, `std(color,opts)`, `emissive(color,intensity,opts)`, `applyShadows`, `disposeObject(root,{textures})` (не трогает shared-текстуры), `seededRandom(seed)`.
- `@shared/map.js`: `WATER_TILES`, `CITIES` (из `@shared/config.js`), `getWirePathTiles(a,b)`, `isTerrainBuildable`, `inBounds`.
- `@shared/engine.js`: `getNode(player, nodeId)` → `{ kind, id, tile, data, def, portsTotal, portsUsed }` (для купленных городов и зданий); `getNode` не работает для закрытых городов — их клетки берите из `CITIES`.
- Игровые id: здания `b1…`, кабели `w1…`, выходы `exit:<cityId>` (`exit:novgorod`, `exit:svetlogorsk`, …).

## Модули и владельцы

### A. `terrain.js` (окружение) — агент «Terrain & environment»
```js
export function createTerrain(scene, { quality = 'high' } = {}) -> {
  group,                 // THREE.Group, уже добавлен в scene
  update(t, dt),         // t, dt в секундах; анимация воды/света/частиц
  setQuality(q),         // 'high' | 'low'
  dispose(),
}
```
Обязанности:
- «Остров»: платформа с верхом на `y=0`, скруглёнными/скошенными краями, толщиной ~1.4 вниз, боковые слои «почвы» (тёмный камень/грунт). Верх — CanvasTexture высокого разрешения (например 2800×1800): клетки 28×18, лёгкая вариация цвета травы/грунта, тонкая сетка, скруглённые «пятачки» под застройку на всех сухопутных клетках кроме клеток городов; русло реки тёмное. Текстура должна читаться как аккуратная диорама, а не как шахматная доска.
- Река: все `WATER_TILES` накрыты анимированной водой (шейдер или CanvasTexture-скролл): бирюзово-синие тона, блики/потоки, пенные кромки; слегка приподнята над верхом (y≈0.02–0.04), без щелей между соседними водными клетками. Вокруг — тёмные влажные берега/камни/камыш (декор только по краям, не внутри клеток, где ставятся гидростанции).
- Декор: низкополигональные деревья/кусты/камни/валуны на внешнем бортике платформы (вне игровых клеток, не мешают городам и обзору), пара декоративных опор ЛЭП/силуэтов на дальнем плане, тёмный «стол» под островом с мягкой сеткой/отражением янтарного света.
- Свет: hemisphere + ambient, тёплый directional (CastShadow, карта 2048/1024, ортографическая камера накрывает весь остров), холодный fill без теней; лёгкая динамика сумерек/дня (плавный цикл ~60 с, не раздражающий). Общий уровень света должен давать читаемую, но атмосферную картинку (не темнота). 
- Оптимизация: не плодить сотни Mesh с тенями; использовать InstancedMesh/merged geometry для декора. `update` — только вода, свет, пара частиц.
- Не добавлять камеру, рендерер, обработчики ввода, HUD.

### B. `models.js` (здания и города) — агент «Models & cities»
```js
export const MODEL_INFO = { mini:{labelY}, battery:{labelY}, transformer:{labelY}, steam:{labelY}, hydro:{labelY}, nuclear:{labelY}, plasma:{labelY} };
export function createBuildingMesh(type, { ghost = false, blueprint = false, accent = '#FFC43D' } = {}) -> THREE.Group
export function createCityMesh(cityId, { locked = false, accent } = {}) -> THREE.Group
```
- Группа-здание: origin в центре клетки на `y=0`, footprint ≤ 0.86×0.86 (кроме декоративных выступов ≤0.1), высота 0.6–1.6. Читаемый силуэт и характерные детали:
  - `mini` — бетонная плита, янтарно-рыжий кожух генератора с вентиляцией, топливный бак-цилиндр, труба, вращающийся маховик/вентилятор, огонёк.
  - `battery` — стальная платформа, 3–4 аккумуляторные ячейки с пульсирующими янтарными/голубыми светящимися полосами, клеммы; визуально «накопитель».
  - `transformer` — три медных катушки с рёбрами, стальной сердечник, керамические изоляторы-вводы сверху, радиаторные рёбра, пульс свечения.
  - `steam` — турбинный цех с окнами, высокая гиперболоидная охлаждающая башня (LatheGeometry) с паром (спрайты, поднимаются и растворяются), дымовая труба, трубы; тёплые окна.
  - `hydro` — бетонная плотина/водослив на воде, поток воды (анимированная полупрозрачная плоскость), машинный зал с бирюзовыми акцентами, вращающийся ротор/турбина, огни.
  - `nuclear` — купол реактора (сфера/полусфера на цилиндре) кремово-стальной, две охлаждающие башни с паром, зелёно-янтарные огни, предупреждающие полосы.
  - `plasma` — токамак: основание, большое светящееся тор-кольцо (оранжево-золотое, пульсирует/вращается), центральная колонна, медные катушки, орбитальные частицы, вертикальный луч/свечение вверх (спрайт). Самая эффектная модель.
- `ghost:true` — полупрозрачная голограмма для превью установки: `group.userData.ghostMaterials = [материалы]` (с `color`/`emissive`, чтобы SceneManager мог перекрасить в зелёный/красный), без теней, `depthWrite:false`, прозрачность ~0.5.
- `blueprint:true` — полупрозрачный «чертёж» для стройки: тот же силуэт в цианово-янтарной голограмме, opacity ~0.3–0.4, можно добавить каркасные рёбра/сетку; без теней.
- Анимации: у группы `group.userData = { kind:'buildingModel', type, labelY, tick(t, dt, ctx) }`, где `ctx = { active, level, status, delivering, blueprint }`. SceneManager вызывает `tick` каждый кадр. Пар/частицы — внутри модели (спрайты), детерминированно, без утечек. В `ghost`/`blueprint` `tick` может быть пустым.
- `createCityMesh`: узел-выход + мини-скайлайн (4–7 домиков с окнами, вывеска-пилон, фонари, опора-порта), акцентный цвет города (`accent` из `CITIES`). Города стоят у краёв: `novgorod (25,8)` справа, `svetlogorsk (2,2)` слева-сверху, `mednogorsk (1,11)` слева-снизу, `atomgrad (21,1)` сверху; скайлайн можно слегка смещать от центра карты к краю (не более 0.45 клетки), чтобы не закрывать соседние клетки. `locked:true` — приглушённая голограмма/тёмный силуэт с редкими огнями и «замком»/крестом, без ярких окон. `group.userData = { kind:'cityModel', cityId, locked, labelY, tick(t, dt, ctx) }`.
- Все Mesh (кроме ghost/blueprint) — `castShadow=true`, `receiveShadow=true` для оснований. Материалы создавать на инстанс (не общие module-level), чтобы `disposeObject` был безопасен.
- Не импортировать SceneManager/камеру/рендерер. Разрешено импортировать только `three`, `layout.js`, `materials.js`, `@shared/*` (для цветов/констант).

### C. `wires.js` (кабели, опоры, импульсы) — агент «Wires & energy flow»
```js
export class WireLayer {
  constructor(parentGroup)                  // parentGroup — группа сцены (мир)
  sync(player, { selectedId = null } = {})  // дифф: создать/обновить/удалить провода по player.wires; player = snapshot.self
  setSelected(id)                           // подсветить выбранный кабель (или null)
  setPreview(preview)                       // null | { fromNodeId, toTile:{x,y}, valid:boolean }
  update(t, dt)                             // анимация импульсов/превью
  dispose()
}
```
- Для каждого кабеля из `player.wires` — группа с id `wire:<wireId>` в `parentGroup`, `group.userData={kind:'wire', id}`. Маршрут: `tileA = getNode(player, wire.a).tile`, `tileB = ...` (для `exit:*` getNode работает, если город куплен), `getWirePathTiles(tileA, tileB)`; мировые точки через `tileToWorld(x, y, WIRE_POLE_HEIGHT)`. Кабель идёт по воздуху: подъём от центра узла к первой опоре, провисающие участки (квадратичные/катенари-сегменты, `WIRE_SAG`), опоры на изломах и каждые ~3–4 клетки (тёмная сталь, траверсы, изоляторы; высота `WIRE_POLE_HEIGHT`). Красиво и аккуратно; кабели не должны выглядеть как ломаная из прямых цилиндров — используйте `TubeGeometry` по `CatmullRomCurve3`/квадратичным кривым.
- Все видимые кабели-меши и «хит-прокси» должны иметь `userData.kind='wire'`, `userData.id=wireId`, чтобы SceneManager мог raycast'ить. Хит-прокси: тонкие/невидимые цилиндры или tube с радиусом ~0.1, `MeshBasicMaterial({ colorWrite:false, depthWrite:false, transparent:true, opacity:0 })` (raycast работает), `renderOrder=-1`. Сами импульсы/спрайты — `raycast = () => {}`.
- Визуализация уровня: цвет/толщина/число жил или изоляторов слегка меняются с уровнем (1..7); во время `status==='upgrading'` — пульсация янтарным/зелёным. Выбранный кабель — яркая янтарная подсветка (эмиссия/цвет + кольцо на опорах не обязательно).
- Поток энергии: для компонент из `player.power.components` с `deliveredKw > 0` собрать множество активных узлов; если оба конца кабеля в активной компоненте — по кривой бегут 2–3 светящихся импульса (спрайты с `createGlowTexture('#FFD76A')`, аддитивное смешивание, скорость ~0.32+…, фаза детерминированная). На неактивных — кабель тёмный, без импульсов. Импульсы движутся по кривой между «началом» и «концом» (направление не критично). 
- `setPreview`: от узла `fromNodeId` (его tile через getNode/из кэша) до `toTile` — светящаяся пунктирная/полупрозрачная линия по L-трассе (как будущий кабель, но без опор или с лёгкими маркерами), янтарная при `valid`, красная при `!valid`. Если `fromNodeId` нет — скрыть. 
- `sync` вызывается ~5–10 раз/с; не пересобирайте геометрию без необходимости: обновляйте только изменившиеся/новые/удалённые провода (сравнивайте level+status+a+b). При смене выбранного — переключайте материалы/эмиссию без пересборки. `update` — только импульсы/пульс. 
- `dispose` — удалить все группы и освободить ресурсы.

### D. `labels.js` (Canvas-спрайты) — агент «Labels & badges»
```js
export function createCityLabel(cityDef, opts = {}) -> THREE.Sprite
// opts: { locked = false, capacityKw, tariff, active = false } — можно вызвать сразу с данными
export function updateCityLabel(sprite, cityDef, opts = {}) -> THREE.Sprite // перерисовывает, если данные изменились
export function createProgressLabel(opts = {}) -> THREE.Sprite
// opts: { title='Строительство', subtitle='', progress=0..1, accent='#FFC43D', width=1.6, height=0.42 }
export function updateProgressLabel(sprite, opts = {}) -> THREE.Sprite
export function createTextBadge(text, opts = {}) -> THREE.Sprite // опционально
```
- Спрайты на CanvasTexture (масштаб 2× для чёткости), `SpriteMaterial({ transparent:true, depthTest:false, depthWrite:false })`, `sizeAttenuation:true`, `renderOrder` 30+, `sprite.raycast = () => {}`. Ширина в мировых единицах: city label ~2.2–2.5, высота ~0.58; progress label ~1.55×0.4.
- Город: тёмная полупрозрачная плашка со скруглением и тонкой рамкой акцента города; первая строка — название (жирный, 30–34px логических, Unbounded/Manrope), вторая — `$0,16/кВт·ч · 900 кВт` (тариф и текущая ёмкость) или для закрытого: `Закрыт · Паровая эра` / `Купить за $7 500`. Для `locked` — приглушённые цвета, пунктирная рамка, иконка замка (нарисовать векторно). `active` — маленькая янтарная точка/молния. Кэшируйте последний ключ в `sprite.userData.key`, чтобы не перерисовывать canvas без изменений. Шрифты: `600 28px "Manrope Variable", "Manrope", sans-serif`, `700 30px "Unbounded Variable", "Unbounded", sans-serif` (шрифты могут догрузиться позже; можно один раз перерисовать после `document.fonts.ready`, если sprite ещё в сцене).
- Прогресс: компактная плашка: строка заголовка (например, `Строительство · 42%` или `Улучшение до III · 65%`), под ней полоса прогресса с янтарной/зелёной заливкой; обводка. `updateProgressLabel` перерисовывает только при изменении title/subtitle/процента (округление до 1%). 
- Никаких размытых мелких надписей: canvas минимум 2×, аккуратные отступы, контраст текста ≥ 4.5:1. 

### E. `SceneManager.js` + `CameraController.js` (лид сцены / интерактивность)
```js
export class SceneManager {
  constructor(container, callbacks = {})
  // callbacks: onTileClick(x,y), onNodeClick(nodeId), onWireClick(wireId), onGroundClick(),
  //            onHover(info|null), onInvalid(text), onCancel(), onReady(), onError(message)
  updateState(snapshot)                 // snapshot из shared/snapshot.js (нужен self)
  setInteraction({ tool, selectedId, wireSourceId }) // tool: null|'mini'|...|'wire'|'demolish'
  setQuality('high'|'low')
  focusNode(nodeId)
  focusTile(x, y)
  resetCamera()
  resize()
  dispose()
}
```
`CameraController` (отдельный файл, API на усмотрение лида, но камера обязана уметь): старт в центре карты, изометрический взгляд (yaw ≈ 45°, elevation ≈ 48°, distance ≈ 45, fov ≈ 36°); ПКМ-перетаскивание и СКМ — панорама с ограничением по границам карты (нахлёст за край ~1.5 клетки); колесо — плавный зум (11…60, clamp); Q/E — плавный поворот на 45° вокруг цели (опционально, но желательно); Home — сброс камеры; touch: пинч-зум двумя пальцами, одно-пальцевый тап = клик; плавное сглаживание (lerp) цели/угла/дистанции; `contextmenu` preventDefault. Камера не должна «уплывать» за карту.
`SceneManager`:
- Рендерер: WebGLRenderer({antialias:true, powerPreference:'high-performance'}), pixelRatio ≤2 (low — 1), shadowMap PCFShadowMap (в three r188 PCFSoft удалён; в low можно выключить), toneMapping ACESFilmic, exposure ~1.05, outputColorSpace SRGB. `setSize` по контейнеру, ResizeObserver. Цикл rAF: обновление камеры, `terrain.update`, `tick` моделей, `wires.update`, подсветок, рендер. Если WebGL недоступен — вызвать `onError` и не ронять приложение.
- `scene.background = SCENE_COLORS.clear`, туман (`FogExp2` или `Fog`), окружение создаётся через `createTerrain(scene, {quality})`.
- `updateState(snapshot)`:
  - Сохранить snapshot; синхронизировать здания: для каждого `player.buildings` — если `status==='building'` или `level===0` — модель `createBuildingMesh(type,{blueprint:true})`, иначе `createBuildingMesh(type)`; при смене типа/варианта — заменить, `disposeObject` старой; позиция `tileToWorld(x,y,0)`; в `group.userData` хранить id/type; при переходе blueprint→real — маленький «pop» (масштаб 0.8→1 за 0.25 с). `tick` вызывать с `ctx={active, level, status, delivering, blueprint}`; `active`: статус ready/upgrading и есть мощность; `delivering`: компонент узла с deliveredKw>0 (по `player.power.components`).
  - Города: для каждого `CITIES` — если куплен (`player.cities[id]?.unlocked`) — `createCityMesh(id,{locked:false})`, иначе `createCityMesh(id,{locked:true})`; менять при изменении статуса; позиция `tileToWorld(x,y,0)`.
  - `wires.sync(player,{selectedId})`.
  - Подписи городов (labels): у каждого города спрайт над моделью (`labelY` из модели + 0.35): `updateCityLabel(sprite, def, {locked, capacityKw, tariff, active})`; locked — тоже показываем (чтобы игрок видел, что можно купить). Позиция обновляется при смене модели.
  - Прогресс-подписи: для каждого здания в статусе building/upgrading — спрайт над моделью: `title` = «Строительство» / «Улучшение до {римская уровень}», `progress = 1 - timer/timerTotal`, `accent` (для upgrading к V — янтарный, иначе циан/белый); у города с `upgrading` — над городом «Расширение города». Удалять, когда статус ready. Обновлять при каждом `updateState` (5–10 Гц). 
  - Подсветка выбора: кольцо/рамка на земле под выбранным узлом (янтарная, пульсирует), для выбранного кабеля — `wires.setSelected`. Если выбран закрытый город — рамка тоже под его клеткой. 
- `setInteraction({tool, selectedId, wireSourceId})`:
  - `selectedId` → подсветка + `wires.setSelected` (если id начинается с `w`). 
  - `tool` — режим стройки: создать/показать ghost-модель `createBuildingMesh(tool,{ghost:true})` на hover-клетке; валидность: `isTerrainBuildable(x,y,tool)` && клетка не занята зданием && это не клетка города; перекрасить `ghostMaterials` в зелёный (`#63D68B`) / красный (`#FF6B5E`); также подсветить клетку на земле (плоскость/рамка). При смене инструмента — пересоздать ghost, при снятии — спрятать. Подсветить доступные клетки? Достаточно клетки под курсором + лёгкая сетка.
  - `tool==='wire'`: подсветка узлов при наведении; если задан `wireSourceId` — `wires.setPreview({fromNodeId, toTile, valid})`; `valid` = наведён узел (не город-замок), не равен источнику, пара ещё не соединена; при наведении на пустую клетку — превью до клетки, `valid:false`. Если источника нет — превью скрыто.
  - `tool==='demolish'`: красная подсветка узла/кабеля/клетки под курсором. 
  - При `tool===null` — hover-подсветка узлов/кабелей (лёгкая), курсор pointer.
- Ввод (через CameraController callbacks):
  - `tool` — тип здания: ЛКМ по карте → `onTileClick(tile.x,tile.y)` (если курсор над клеткой; иначе `onInvalid('Выберите клетку на карте')`). Клик по существующему зданию тоже трактуется как клик по клетке.
  - `tool==='wire'`: ЛКМ по узлу → `onNodeClick(nodeId)` (для закрытого города — `onInvalid('Город ещё не подключён')`); ЛКМ по пустой земле → `onInvalid('Кабель подключается только к зданию или выходу в город')`; по кабелю — игнор/onInvalid. 
  - `tool==='demolish'`: ЛКМ по узлу → `onNodeClick(nodeId)`, по кабелю → `onWireClick(wireId)`, по пустой земле — ничего.
  - `tool===null`: ЛКМ по узлу → `onNodeClick(nodeId)`; по кабелю → `onWireClick(wireId)`; по земле/вне поля → `onGroundClick()`.
  - ПКМ без перетаскивания (<5px) → `onCancel()` (снять инструмент/выделение). Перетаскивание ПКМ/СКМ панорамирует. Колесо — зум. 
  - `onHover(info|null)`: при `tool===null` и наведении на узел/кабель — `{ title, subtitle, detail, tone: 'amber'|'cyan'|'muted'|'green', clientX, clientY }` (координаты из последнего pointer-события). Формируй понятные русские строки: здание — название + уровень/статус, мощность/бонус; город — название, тариф/ёмкость или «Закрыт до ...»; кабель — «Кабель · уровень N · X кВт». Вызывать при смене цели (и обновлять clientX/clientY при движении, можно через rAF-троттлинг). При уходе курсора — `onHover(null)`. В режимах стройки/кабеля/сноса onHover(null) (тултип не нужен).
  - `onInvalid` вызывать по клику, не по движению.
- `focusNode(id)` / `focusTile(x,y)` → плавный перелёт камеры к клетке (для `exit:*` — клетка из CITIES, для зданий — из текущего snapshot; для `wire id` — к середине). `resetCamera()` → сброс. 
- Производительность и стабильность: `updateState` вызывается 5–10 раз/с — не создавать заново то, что не изменилось; все слушатели и rAF корректно чистить в `dispose()`; несколько экземпляров не должны конфликтовать (никаких глобальных синглтонов кроме shared-текстур). 
- Не использовать пост-процессинг (bloom/composer) — свечение достигается эмиссивными материалами, спрайтами и additive-текстурами.

## Что проверяет лид сцены
- `npm run build` после появления всех модулей (или `npx vite build`). Mismatch интерфейсов исправлять в своих файлах, чужие модули не переписывать без необходимости; о найденных багах в чужих модулях сообщать в отчёте (или аккуратно исправлять только явные опечатки, перечисляя их).

## Визуальный ориентир
- Палитра: тёмный сине-зелёный остров, бирюзовая река, тёплый янтарный свет, медь/сталь/бетон. Без фиолетового/индиго, без «кислотных» неоновых цветов кроме плазмы (янтарно-золотая). 
- Стиль: добротная стилизованная low-poly диорама с деталями, мягкими тенями и аккуратными огнями; читаемость важнее фотореализма.
