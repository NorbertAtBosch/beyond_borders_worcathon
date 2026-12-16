import { mountChat } from './chat.js';
import { mountDashboard } from './dashboard.js';
import { initThemeToggle } from './theme.js';
import { mountNotificationBell } from './components/notificationBell.js';
import { resumePendingFacts } from './notifyBooking.js';

const view = document.getElementById('view');

function safeLocalStorage() {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem() {} };
  }
}

function route() {
  const hash = location.hash || '#/';
  const trips = hash.startsWith('#/trips');
  view.replaceChildren();
  document.body.dataset.route = trips ? 'trips' : 'search';
  if (trips) mountDashboard(view);
  else mountChat(view);
  for (const a of document.querySelectorAll('.appnav a')) {
    const active = a.getAttribute('href') === (trips ? '#/trips' : '#/');
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

initThemeToggle(document.querySelector('[data-theme-toggle]'), { root: document.documentElement, storage: safeLocalStorage() });
try {
  mountNotificationBell(document.querySelector('[data-notifications]'));
  resumePendingFacts();
} catch {
  // a notification failure must never stop routing
}
window.addEventListener('hashchange', route);
route();
