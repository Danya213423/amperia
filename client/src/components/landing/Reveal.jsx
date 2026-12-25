import { useEffect, useRef, useState } from 'react';

/**
 * Мягкое появление секции при прокрутке (IntersectionObserver).
 * Контент остаётся доступным: при отсутствии IO или prefers-reduced-motion
 * блок показывается сразу (см. landing.css).
 */
export default function Reveal({
  as: Tag = 'div',
  children,
  className = '',
  delay = 0,
  style,
  ...rest
}) {
  const ref = useRef(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;

    if (typeof IntersectionObserver === 'undefined') {
      setShown(true);
      return undefined;
    }

    let observer;
    try {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              setShown(true);
              observer.unobserve(entry.target);
            }
          }
        },
        { threshold: 0.1, rootMargin: '0px 0px -6% 0px' },
      );
      observer.observe(el);
    } catch {
      setShown(true);
      return undefined;
    }

    return () => observer.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      className={`landing-reveal${shown ? ' is-visible' : ''}${className ? ` ${className}` : ''}`}
      style={{ '--reveal-delay': `${delay}ms`, ...(style || {}) }}
      {...rest}
    >
      {children}
    </Tag>
  );
}
