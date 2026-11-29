/** Pure DOM and card-rendering primitives (no session state). */

export const $ = (id) => document.getElementById(id);

export const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const RED = new Set(['H', 'D']);
export const DIE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
export const rnd = () => 1 + Math.floor(Math.random() * 6);
export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function cardHTML(card, opts = {}) {
  const { landscape = false, clickable = false, sel = false, healable = false, locked = false, size = '' } = opts;
  const red = (card.suit && RED.has(card.suit)) || card.color === 'red' ? ' red' : '';
  const rank = card.kind === 'joker' ? '★' : card.rank;
  const suit = card.suit ? SUIT[card.suit] : '';
  const cls = ['card', red, size, clickable ? 'clickable' : '', landscape ? 'landscape' : '',
               sel ? 'selected' : '', healable ? 'healable' : '', locked ? 'locked' : ''].filter(Boolean).join(' ');
  const lock = locked ? '<span class="lockBadge">🔒</span>' : '';
  return `<div class="${cls}" data-card="${card.id}">${lock}<span class="rank">${rank}</span><span class="suit">${suit}</span></div>`;
}


export function logClass(line) {
  if (/defeated|eliminated|landscape/.test(line)) return 'bad';
  if (/revives|heals/.test(line)) return 'good';
  if (/challenges|joins the battle|braces/.test(line)) return 'info';
  if (/battle finished/.test(line)) return 'note';
  return '';
}

