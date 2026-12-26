import './mod/ai-war/index.js'; // AI-WAR MOD
import './mod/green-archipelago/index.js'; // GREEN-ARCHIPELAGO MOD
/**
 * Точка входа клиента «АМПЕРИЯ».
 *
 * Глобально подключаются только шрифты и базовые слои стилей (токены + reset/утилиты).
 * Стили страниц и компонентов каждый модуль импортирует сам.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@fontsource-variable/unbounded';
import '@fontsource-variable/manrope';
import './styles/tokens.css';
import './styles/base.css';

import App from './App.jsx';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('АМПЕРИЯ: не найден контейнер #root для монтирования приложения');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
