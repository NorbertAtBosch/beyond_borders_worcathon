import { mountChat } from './chat.js';
import { mountDashboard } from './dashboard.js';

const view = document.getElementById('view');

function route() {
  const hash = location.hash || '#/';
  view.replaceChildren();
  if (hash.startsWith('#/trips')) mountDashboard(view);
  else mountChat(view);
  for (const a of document.querySelectorAll('nav a')) {
    a.classList.toggle('active', a.getAttribute('href') === (hash.startsWith('#/trips') ? '#/trips' : '#/'));
  }
}

window.addEventListener('hashchange', route);
route();
