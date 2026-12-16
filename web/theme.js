import { icon } from './components/icons.js';

export const THEME_KEY = 'bb.theme.v1';

export function readTheme(storage) {
  try {
    return storage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function writeTheme(storage, theme) {
  try {
    storage.setItem(THEME_KEY, theme);
  } catch {
    // best effort
  }
}

export function applyTheme(root, theme) {
  if (theme === 'dark') root.dataset.theme = 'dark';
  else delete root.dataset.theme;
}

/** Wire the app-bar toggle: syncs aria-pressed and icon, flips + persists on click. */
export function initThemeToggle(button, { root, storage }) {
  if (!button) return;
  let theme = readTheme(storage);
  const sync = () => {
    applyTheme(root, theme);
    button.setAttribute('aria-pressed', String(theme === 'dark'));
    button.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon'); // constant markup only
  };
  button.addEventListener('click', () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    writeTheme(storage, theme);
    sync();
  });
  sync();
}
