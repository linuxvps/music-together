import { $, show, isSheetOpen, sheetHooks } from './ui.js';

/** Chat + reactions, shared by host and listener. */
export function setupSocial(sig, myId) {
  const log = $('chatLog');
  let unread = 0, lastFrom = null;

  const setUnread = (n) => {
    unread = n;
    document.querySelectorAll('[data-unread]').forEach((b) => { b.textContent = n; show(b, n > 0); });
    $('chatTopBtn').setAttribute('aria-label', n ? `Chat, ${n} unread` : 'Chat');
  };
  // Messages count as read once the Chat card is at least half on screen.
  let cardSeen = false;
  new IntersectionObserver(([e]) => { cardSeen = e.isIntersecting; if (cardSeen) setUnread(0); }, { threshold: 0.5 }).observe($('chatCard'));
  $('chatTopBtn').onclick = () => {
    $('chatCard').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    $('chatCard').focus({ preventScroll: true });
  };
  sheetHooks.chatSheet = (open) => { if (open) { setUnread(0); scrollDown(); } };
  const scrollDown = () => { const b = $('chatBody'); b.scrollTop = b.scrollHeight; };

  function add(li, from) {
    show('chatEmpty', false);
    if (from !== lastFrom) li.classList.add('gap');
    lastFrom = from;
    const b = $('chatBody');
    const atBottom = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
    log.append(li);
    while (log.children.length > 200) log.firstChild.remove();
    if (atBottom) scrollDown();
  }

  const api = {
    system(text) {
      const li = document.createElement('li');
      li.className = 'sys';
      li.textContent = text;
      add(li, null);
    },
  };

  sig.on('chat', (m) => {
    const mine = m.from === myId();
    const li = document.createElement('li');
    li.dir = 'auto';
    if (mine) li.classList.add('me');
    if (!mine && m.from !== lastFrom) {
      const b = document.createElement('b');
      b.textContent = m.name;
      li.append(b);
    }
    li.append(document.createTextNode(m.text));
    add(li, m.from);
    peek(m.name, m.text, mine);
    if (!mine && !isSheetOpen('chatSheet') && !cardSeen) setUnread(unread + 1);
  });

  sig.on('react', (m) => {
    if (matchMedia('(prefers-reduced-motion:reduce)').matches) return;
    const f = document.createElement('span');
    f.className = 'floater';
    f.textContent = m.emoji;
    f.style.left = `${15 + Math.random() * 70}%`;
    $('floaters').append(f);
    setTimeout(() => f.remove(), 2700);
  });

  /** The Chat card shows the latest 2 messages. */
  function peek(name, text, mine) {
    const li = document.createElement('li');
    li.dir = 'auto';
    const b = document.createElement('b');
    b.textContent = mine ? 'You' : name;
    li.append(b, document.createTextNode(` ${text}`));
    $('chatPeek').append(li);
    while ($('chatPeek').children.length > 2) $('chatPeek').firstChild.remove();
    show('chatPeekEmpty', false);
  }

  for (const [form, input] of [['chatForm', 'chatInput'], ['cardChatForm', 'cardChatInput']]) {
    $(form).addEventListener('submit', (e) => {
      e.preventDefault();
      const text = $(input).value.trim();
      if (text && sig.send({ t: 'chat', text })) $(input).value = '';
    });
  }

  document.querySelector('.reactions').addEventListener('click', (e) => {
    const emoji = e.target.closest('button')?.dataset.emoji;
    if (emoji) sig.send({ t: 'react', emoji });
  });

  return api;
}
