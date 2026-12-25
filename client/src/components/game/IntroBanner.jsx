/**
 * АМПЕРИЯ — короткая стартовая плашка «В БОЙ!» (IntroBanner).
 *
 * Прозрачный полноэкранный слой (pointer-events: none) поверх сцены:
 * расходящиеся лучи, молнии, янтарное свечение и крупный заголовок.
 * Через ~1.45 с вызывает onDone(); таймер очищается при размонтировании.
 *
 * API:
 *   <IntroBanner onDone={fn} />
 */
import { useEffect, useRef } from 'react';
import '../../styles/game-over.css';

/** Длительность показа, мс. Должна совпадать с длительностью анимаций в game-over.css. */
export const INTRO_DURATION_MS = 1450;

function Bolt({ variant }) {
  return (
    <span className={`go-intro__bolt go-intro__bolt--${variant}`} aria-hidden="true">
      <svg viewBox="0 0 64 150" fill="none" xmlns="http://www.w3.org/2000/svg" focusable="false">
        <path
          pathLength="1"
          d="M46 4 12 82h19L18 146l36-64H34L52 4Z"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </span>
  );
}

export function IntroBanner({ onDone }) {
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const timer = setTimeout(() => {
      const callback = onDoneRef.current;
      if (typeof callback === 'function') {
        try {
          callback();
        } catch {
          /* Ошибка обработчика не должна ломать снятие плашки. */
        }
      }
    }, INTRO_DURATION_MS);

    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="go-intro" role="status" aria-live="polite" aria-atomic="true">
      <span className="sr-only">Матч начался. В бой!</span>

      <div className="go-intro__stage" aria-hidden="true">
        <div className="go-intro__glow" />
        <div className="go-intro__rays" />
        <div className="go-intro__ring" />

        <Bolt variant="l" />
        <Bolt variant="r" />

        <p className="go-intro__eyebrow">Энергетическая гонка</p>
        <h1 className="go-intro__title">В БОЙ!</h1>
        <div className="go-intro__streak" />
      </div>
    </div>
  );
}

export default IntroBanner;
