# GamePage — интеграционный контракт

`client/src/pages/GamePage.jsx` — единственный владелец игрового экрана и UI-состояния (не Zustand):
`tool`, `selectedId`, `wireSourceId`, `panelTab`, `hoverInfo`, `menuOpen`, `intro`, `sceneError`.

## Компоненты и их пропсы
```jsx
<TopBar snapshot={game} self={self} settings={settings}
        onToggleSound={() => updateSettings({ sound: !settings.sound })}
        onOpenMenu={() => setMenuOpen(true)}
        onOpenHelp={() => setModal('rules')} />
<RaceBar standings={game.standings} selfId={self.id} goal={game.goal} status={game.status} />
<EventFeed feed={game.feed} limit={3} />
<TutorialCard snapshot={game} self={self} />
<RightPanel snapshot={game} self={self} selectedId={selectedId} panelTab={panelTab}
            onTabChange={setPanelTab} onCloseSelection={() => setSelectedId(null)}
            onUpgrade={handleUpgrade} onDemolish={handleDemolish} onResearch={handleResearch}
            onBuyCity={handleBuyCity} onFocusCity={handleFocusCity} />
<BuildBar tool={tool} onSelectTool={handleSelectTool} self={self} disabled={game.status !== 'playing'} />
<ModeBanner tool={tool} wireSourceId={wireSourceId} onCancel={handleCancel} />
<HoverTooltip info={hoverInfo} />
<IntroBanner key={introKey} onDone={() => setIntro(false)} />
<GameMenu open={menuOpen} onClose={() => setMenuOpen(false)} onLeave={handleLeave} mode={gameMode} elapsed={game.elapsed} />
<GameOverOverlay snapshot={game} mode={gameMode} isHost={isHost} selfId={self.id}
                  onRematch={handleRematch} onBackToLobby={handleBackToLobby} onExitToMenu={handleLeave} />
```
`isHost = gameMode === 'online' && room?.hostId === profile.playerId`.
`snapshot = game` из стора. `self = game.self`.

## SceneManager
```js
new SceneManager(containerRef.current, {
  onTileClick, onNodeClick, onWireClick, onGroundClick, onHover, onInvalid, onCancel, onError, onReady
});
```
- Создаётся один раз при монтировании GamePage; `dispose()` при размонтировании. Колбэки стабильны и читают актуальные значения через `useRef` (`stateRef.current = { tool, selectedId, wireSourceId, game }`), чтобы не пересоздавать сцену.
- `scene.updateState(game)` на каждом изменении `game`; `scene.setInteraction({tool, selectedId, wireSourceId})` на изменении этих трёх; `scene.setQuality(settings.quality)`; `scene.focusNode(id)`; `scene.resetCamera()` при новом матче.
- Если конструктор бросил ошибку или `onError(message)` — показать DOM-заглушку «Не удалось запустить 3D-сцену» с текстом и кнопкой выхода; HUD можно не рендерить.

## Обработчики
- `handleSelectTool(next)`: `'wire'`, `'demolish'` или тип здания. Повторный клик по активному инструменту снимает его. Смена инструмента сбрасывает `selectedId`, `wireSourceId` (при входе в wire), `hoverInfo`. Звук `click`. 
- `onTileClick(x,y)` (режим стройки): `sendGameAction({type:'build', building: toolRef.current, x, y})`; при успехе `playSound('place')`; инструмент остаётся активным (удобно ставить несколько), ПКМ/Esc снимает. 
- `onNodeClick(nodeId)`:
  - `tool === 'wire'`: если нет `wireSourceId` → `setWireSourceId(nodeId)`, звук `click`; если тот же → снять источник; иначе `sendGameAction({type:'wire', a:wireSourceId, b:nodeId})`; успех → `playSound('wire')`, `setWireSourceId(null)` (инструмент остаётся, можно тянуть следующий кабель); ошибка → источник остаётся, тост уже показан.
  - `tool === 'demolish'`: `sendGameAction({type:'demolish', id:nodeId})`; успех → `playSound('demolish')`, сбросить `selectedId`, если совпал.
  - `tool === null`: `setSelectedId(nodeId)`, `playSound('click')`.
- `onWireClick(wireId)`: `demolish` → снос; `tool === null` → `setSelectedId(wireId)`. В wire-режиме SceneManager сам не шлёт onWireClick.
- `onGroundClick()`: `tool === null` → `setSelectedId(null)`.
- `onCancel()` / Esc: если `wireSourceId` → сбросить его; иначе если `tool` → `setTool(null)`; иначе если `selectedId` → `setSelectedId(null)`; иначе (только Esc) → `setMenuOpen(true)`. 
- `onHover(info)`: `setHoverInfo(info)`.
- `onInvalid(text)`: `addToast({ type:'warning', message:text })` (дедуп в сторе), `playSound('error')`.
- `handleUpgrade(id)`: `sendGameAction({type:'upgrade', id})`; успех → `playSound('upgrade')`.
- `handleDemolish(id)`: `sendGameAction({type:'demolish', id})`; успех → `playSound('demolish')`, если `selectedId === id` → сбросить.
- `handleResearch()`: `sendGameAction({type:'research'})`; успех → `playSound('research')`.
- `handleBuyCity(cityId)`: `sendGameAction({type:'buy_city', city: cityId})`; успех → `scene.focusNode('exit:'+cityId)`, `setTool('wire')`, `setWireSourceId(null)`, `setSelectedId(null)`, `addToast({type:'success', title:'Город подключён', message:'Соедините новый выход кабелем с вашей сетью.'})`.
- `handleFocusCity(cityId)`: `scene.focusNode('exit:'+cityId)`.
- `handleLeave()`: `setMenuOpen(false)`; `await leaveMatch()` (offline/online, переход на главную; чистит store). 
- `handleRematch()`: `await requestRematch()`; при ошибке тост покажет обёртка. При новом матче (status стал `playing` после `finished`) сбросить локальные состояния, `introKey++`, `scene.resetCamera()`.
- `handleBackToLobby()`: `await backToLobbyAction()`.

## Клавиатура (window keydown, использовать `event.code`, не `event.key` — работает в русской раскладке)
- Не реагировать, если фокус в `input/textarea/select/[contenteditable]`, открыта модалка (`modal`) или `menuOpen`, или `game.status !== 'playing'`.
- `Escape` → `handleCancel(/*fromEsc*/ true)`.
- `Digit1`…`Digit7` → выбор здания из `BUILDING_ORDER`.
- `KeyC` → `wire`, `KeyX` → `demolish`.
- `KeyU` → улучшить `selectedId` (если выбран не null) через `handleUpgrade`.
- `Delete` / `Backspace` → снести `selectedId`, если выбран и это не `exit:*` (иначе движок вернёт ошибку, тост).
- `event.preventDefault()` для обработанных клавиш (кроме модификаторов/повторов, повторы можно игнорировать).
- Q/E/Home — камера (их обрабатывает CameraController, не GamePage).

## Звук по событиям
- Подписка на `game.feed`: при появлении новой записи (id больше предыдущего максимума; при монтировании запомнить текущий максимум и не проигрывать старые): `research` → `research`, `city` → `place`/`join`, `max` → `upgrade`, `win` → `playSound(winnerId === self.id ? 'win' : 'lose')`, `peak` → `peak`. 
- Локальные действия: см. обработчики. Клики по кнопкам HUD (TopBar, BuildBar, RightPanel) могут сами вызывать `playSound` или полагаться на GamePage; главное — есть звук установки, кабеля, улучшения, сноса, исследования, победы/поражения/пика.

## Разметка и CSS (`client/src/styles/game.css`, импортируется из GamePage)
```
.game-page (fixed inset 0, overflow hidden, background #070c0e)
  .game-canvas (absolute inset 0)                  // сюда монтируется сцена
  .game-vignette (absolute inset 0, pointer-events none, лёгкое затемнение краёв)
  .game-hud (absolute inset 0, pointer-events none, z-index 10)
    .game-topbar-wrap (absolute top 0 left 0 right 0; pointer-events none; дети auto)
    .game-racebar-wrap (absolute top 10px left 50% translateX(-50%); z-index 2; pointer-events none; дети auto)
    .game-left-col (absolute top 84px left 16px width 300px; display flex column gap 10px; pointer-events none; дети auto)
    .game-right-col (absolute top 84px right 16px bottom 122px width 332px; pointer-events none; дети auto; внутри RightPanel сам скроллится)
    .game-bottom-wrap (absolute bottom 14px left 50% translateX(-50%); max-width calc(100vw - 32px); pointer-events none; дети auto)
    ModeBanner (позиционируется своим CSS; обычно top ~106px по центру)
    HoverTooltip, ToastHost (глобальный)
    IntroBanner, GameMenu, GameOverOverlay (оверлеи)
```
- `pointer-events: none` у контейнеров HUD и `auto` у интерактивных панелей/кнопок — обязательно, чтобы сцена получала мышь.
- TopBar и RaceBar не должны пересекаться на 1280×720/1440×900; левая колонка не перекрывает RaceBar; правая панель не заезжает на BuildBar (bottom 122px). 
- Адаптив: < 1200px — правая панель 300px, левая 270px; < 1060px — скрыть левую колонку (TutorialCard/EventFeed), правая 280px; < 820px — правая панель скрывается или становится выдвижной (не критично для игры, но не должно ломать сцену); BuildBar скроллится по горизонтали.
- Тёмная виньетка: радиальный градиент, прозрачный в центре.
- DOM-заглушка при `sceneError`: по центру карточка с сообщением и кнопкой «Выйти в меню».
- При отсутствии `game` — экран загрузки по центру («Подключение к матчу…») с кнопкой выхода.

## Сброс при новом матче
- Эффект на `game?.status`: при переходе `finished` → `playing` (реванш) сбросить `tool/selectedId/wireSourceId/hoverInfo/menuOpen`, `panelTab='tech'`, `setIntro(true)`, `introKey++`, `scene.resetCamera()`. 
- Эффект на `game.status === 'finished'`: снять инструмент, `wireSourceId`, `hoverInfo`, закрыть меню.
