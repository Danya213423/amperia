/**
 * Правая панель игры «АМПЕРИЯ».
 * Если selectedId указывает на существующий объект (здание, кабель, выход в город — в т.ч. закрытый),
 * показывается SelectionPanel. Иначе — вкладки «Технологии» и «Рынки».
 *
 * Высоту панели ограничивает GamePage (обёртка с max-height/height), внутри панели — свой скролл.
 */
import { useEffect, useMemo } from 'react';
import Icon from '../ui/Icon.jsx';
import { CITIES, ERAS } from '@shared/config.js';
import { getResearchStatus } from '@shared/engine.js';
import { formatLevel } from '../../lib/format.js';
import SelectionPanel from './panel/SelectionPanel.jsx';
import TechPanel from './panel/TechPanel.jsx';
import CitiesPanel from './panel/CitiesPanel.jsx';
import { num, resolveSelection } from './panel/ui.jsx';
import '../../styles/game-panel.css';

export default function RightPanel({
  snapshot,
  self,
  selectedId = null,
  panelTab = 'tech',
  onTabChange,
  onCloseSelection,
  onUpgrade,
  onDemolish,
  onResearch,
  onBuyCity,
  onFocusCity,
}) {
  const player = self || snapshot?.self || null;

  const target = useMemo(() => resolveSelection(player, selectedId), [player, selectedId]);
  const stale = Boolean(selectedId) && !target;

  // Выбранный объект исчез (например, снесён) — просим GamePage сбросить выделение.
  useEffect(() => {
    if (stale && typeof onCloseSelection === 'function') onCloseSelection();
  }, [stale, onCloseSelection]);

  if (!player) {
    return (
      <aside className="gp-panel" aria-label="Панель управления">
        <div className="gp-panel__scroll scroll-thin gp-stack">
          <p className="gp-lead">Ожидание данных матча…</p>
        </div>
      </aside>
    );
  }

  const tab = panelTab === 'cities' ? 'cities' : 'tech';
  const eraIndex = Math.max(0, Math.min(ERAS.length - 1, Math.floor(num(player.era, 0))));
  const research = getResearchStatus(player);
  const citiesUnlocked = CITIES.reduce((count, city) => count + (player.cities?.[city.id]?.unlocked ? 1 : 0), 0);

  return (
    <aside className="gp-panel" aria-label="Панель управления">
      {target ? (
        <SelectionPanel
          player={player}
          target={target}
          onClose={onCloseSelection}
          onUpgrade={onUpgrade}
          onDemolish={onDemolish}
          onBuyCity={onBuyCity}
          onFocusCity={onFocusCity}
        />
      ) : (
        <>
          <div className="gp-tabs" role="tablist" aria-label="Разделы панели">
            <button
              type="button"
              role="tab"
              id="gp-tab-tech"
              aria-selected={tab === 'tech'}
              aria-controls="gp-tabpanel"
              className={`gp-tab${tab === 'tech' ? ' gp-tab--active' : ''}`}
              onClick={() => onTabChange?.('tech')}
            >
              <Icon name="sparkles" size={14} strokeWidth={2} />
              <span>Технологии</span>
              <span className="gp-tab__count">{formatLevel(eraIndex + 1)}</span>
              {research.canResearch ? (
                <span className="gp-tab__dot" title="Доступно исследование" aria-label="Доступно исследование" />
              ) : null}
            </button>

            <button
              type="button"
              role="tab"
              id="gp-tab-cities"
              aria-selected={tab === 'cities'}
              aria-controls="gp-tabpanel"
              className={`gp-tab${tab === 'cities' ? ' gp-tab--active' : ''}`}
              onClick={() => onTabChange?.('cities')}
            >
              <Icon name="city" size={14} strokeWidth={2} />
              <span>Рынки</span>
              <span className="gp-tab__count">
                {citiesUnlocked}/{CITIES.length}
              </span>
            </button>
          </div>

          <div
            className="gp-panel__scroll scroll-thin gp-stack"
            id="gp-tabpanel"
            role="tabpanel"
            aria-labelledby={tab === 'tech' ? 'gp-tab-tech' : 'gp-tab-cities'}
            tabIndex={0}
          >
            {tab === 'cities' ? (
              <CitiesPanel
                player={player}
                onUpgrade={onUpgrade}
                onBuyCity={onBuyCity}
                onFocusCity={onFocusCity}
              />
            ) : (
              <TechPanel player={player} goal={snapshot?.goal} onResearch={onResearch} />
            )}
          </div>
        </>
      )}
    </aside>
  );
}
