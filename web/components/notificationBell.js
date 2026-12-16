import { el, svg } from '../dom.js';
import { icon } from './icons.js';
import { timeAgo } from '../format.js';
import {
  subscribe, loadNotifications, markRead, markAllRead, clearNotifications, unreadCount,
  emitExternalChange, takeNotificationsNotice, NOTIFICATIONS_KEY,
} from '../store/notifications.js';

const LEGACY_SUFFIX = ' · Simulated – no real booking was made';

/** Strip the legacy suffix from bodies already saved in localStorage. */
export function displayBody(text) {
  if (typeof text !== 'string') return '';
  return text.endsWith(LEGACY_SUFFIX) ? text.slice(0, -LEGACY_SUFFIX.length) : text;
}

/**
 * Bell + dropdown panel for the notification centre.
 * @param {Element|null} container
 */
export function mountNotificationBell(container, { storage, now = () => Date.now() } = {}) {
  if (!container) return { open() {}, close() {}, destroy() {} };

  const badge = el('span', { className: 'notif-badge', testid: 'notif-badge', hidden: true, attrs: { 'aria-hidden': 'true' } });
  const bell = el('button', {
    className: 'icon-btn notif-bell', type: 'button', testid: 'notif-bell',
    attrs: { 'aria-expanded': 'false', 'aria-controls': 'notif-panel', 'aria-label': 'Notifications' },
  }, svg(icon('bell')), badge);
  const title = el('h2', { id: 'notif-title' }, 'Notifications');
  const markAll = el('button', { className: 'btn', type: 'button', testid: 'notif-mark-all' }, 'Mark all read');
  const clear = el('button', { className: 'btn', type: 'button', testid: 'notif-clear' }, 'Clear');
  const body = el('div', { className: 'notif-body-wrap' });
  const panel = el('div', {
    id: 'notif-panel', className: 'notif-panel', testid: 'notif-panel', hidden: true, tabIndex: -1,
    attrs: { role: 'region', 'aria-labelledby': 'notif-title' },
  }, el('div', { className: 'notif-head' }, title, markAll, clear), body);
  const live = el('div', { className: 'visually-hidden', testid: 'notif-live', attrs: { 'aria-live': 'polite' } });
  container.replaceChildren(bell, panel, live);

  let isOpen = false;
  let timer = null;

  function renderBadge() {
    const n = unreadCount(storage);
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.hidden = n === 0;
    bell.setAttribute('aria-label', n ? `Notifications, ${n} unread` : 'Notifications');
  }

  function factsBlock(it) {
    if (it.factsState === 'pending') {
      return el('p', { className: 'notif-facts-pending', testid: 'notif-facts-pending' },
        `Finding a few facts about ${it.subject?.destination ?? 'this place'}…`);
    }
    if (it.factsState !== 'ready' || !it.facts.length) return null;
    const box = el('div', { className: 'notif-facts', testid: 'notif-facts' },
      el('p', { className: 'notif-facts-head' }, 'Did you know? '),
      el('ul', {}, ...it.facts.map((f) => el('li', {}, f))));
    box.firstChild.append(el('span', { className: 'tag notif-ai', testid: 'notif-ai-label' }, 'AI-written'));
    if (it.factsSource) {
      box.append(el('p', { className: 'fine' }, 'Based on Wikipedia: ',
        el('a', { href: it.factsSource.url, target: '_blank', rel: 'noopener noreferrer' }, it.factsSource.title)));
    }
    return box;
  }

  function itemEl(it) {
    const t = el('h3', { className: 'notif-title', tabIndex: -1 }, it.title);
    const li = el('li', {
      className: 'notif-item', testid: 'notif-item',
      dataset: { id: it.id, unread: String(!it.read), kind: it.kind },
    });
    if (!it.read) li.append(el('span', { className: 'notif-dot', attrs: { 'aria-hidden': 'true' } }), el('span', { className: 'visually-hidden' }, 'Unread'));
    li.append(t);
    li.append(el('p', { className: 'notif-body' }, displayBody(it.body)),
      el('time', { className: 'notif-time', dateTime: it.createdAt }, timeAgo(it.createdAt, now())));
    if (!it.read) {
      li.append(el('button', {
        className: 'btn notif-read', type: 'button', testid: 'notif-mark-read',
        attrs: { 'aria-label': `Mark '${it.title}' as read` },
        onclick: () => {
          const hadFocus = li.contains(document.activeElement);
          markRead(it.id, storage);
          if (hadFocus && (document.activeElement === panel || document.activeElement === document.body)) {
            const again = [...body.querySelectorAll('.notif-item')].find((n) => n.dataset.id === it.id);
            (again?.querySelector('.notif-title') ?? panel).focus();
          }
        },
      }, 'Mark as read'));
    }
    const facts = factsBlock(it);
    if (facts) li.append(facts);
    return li;
  }

  function renderPanel() {
    const items = loadNotifications(storage);
    const unread = items.filter((i) => !i.read).length;
    markAll.disabled = unread === 0;
    clear.disabled = items.length === 0;
    const kids = [];
    const notice = takeNotificationsNotice();
    if (notice) kids.push(el('p', { className: 'notif-notice', attrs: { role: 'status' } }, notice));
    if (!items.length) kids.push(el('p', { className: 'notif-empty', testid: 'notif-empty' }, 'No notifications yet.'));
    else kids.push(el('ul', { className: 'notif-list' }, ...items.map(itemEl)));
    body.replaceChildren(...kids);
  }

  /** Re-render and keep focus sensible when the focused control vanished or got disabled. */
  function refresh(keepFocus) {
    renderBadge();
    if (!isOpen) return;
    const active = document.activeElement;
    renderPanel();
    if (keepFocus && active && !document.contains(active) ) panel.focus();
    else if (active === markAll && markAll.disabled || active === clear && clear.disabled) panel.focus();
  }

  const onPointerDown = (e) => { if (!container.contains(e.target)) close(false); };

  function open() {
    if (isOpen) return;
    isOpen = true;
    renderPanel();
    panel.hidden = false;
    bell.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onPointerDown);
    timer = setInterval(() => {
      if (!isOpen) return;
      for (const t of body.querySelectorAll('time.notif-time')) t.textContent = timeAgo(t.dateTime, now());
    }, 60000);
    panel.focus();
  }

  function close(focusBell = true) {
    if (!isOpen) return;
    isOpen = false;
    panel.hidden = true;
    bell.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onPointerDown);
    clearInterval(timer);
    timer = null;
    if (focusBell) bell.focus();
  }

  bell.addEventListener('click', () => (isOpen ? close() : open()));
  container.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) { e.preventDefault(); close(); }
  });
  container.addEventListener('focusout', (e) => {
    if (isOpen && e.relatedTarget && !container.contains(e.relatedTarget)) close(false);
  });
  markAll.addEventListener('click', () => { markAllRead(storage); });
  clear.addEventListener('click', () => { clearNotifications(storage); });

  const unsub = subscribe((e) => {
    if (e.type === 'add' && e.item) live.textContent = `New notification: ${e.item.title}`;
    refresh(true);
  });
  const onStorage = (e) => { if (e.key === NOTIFICATIONS_KEY) emitExternalChange(); };
  window.addEventListener('storage', onStorage);
  renderBadge();

  function destroy() {
    close(false);
    unsub();
    window.removeEventListener('storage', onStorage);
    container.replaceChildren();
  }

  return { open, close, destroy };
}
