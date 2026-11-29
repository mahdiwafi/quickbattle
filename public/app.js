const socket = io();
let view = null;
let roomCode = null;
let selected = null; // card id from hand
let targetSeat = null;
let toastTimer = null;

const $ = (id) => document.getElementById(id);
const DIE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const rnd = () => 1 + Math.floor(Math.random() * 6);
let shownExchange = -1;
let diceTimer = null;
const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
const RED = new Set(['H', 'D']);

function guestId() {
  let id = localStorage.getItem('qb-guest');
  if (!id) {
    id = 'g-' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem('qb-guest', id);
  }
  return id;
}

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

const emit = (event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));

function cardHTML(card, opts = {}) {
  const { landscape = false, clickable = false, sel = false, hidden = false } = opts;
  if (hidden) return `<div class="card hidden"></div>`;
  const red = card.suit && RED.has(card.suit) ? ' red' : '';
  const rank = card.kind === 'joker' ? '★' : card.rank;
  const suit = card.suit ? SUIT[card.suit] : '';
  const cls = ['card', red, clickable ? 'clickable' : '', landscape ? 'landscape' : '', sel ? 'selected' : '']
    .filter(Boolean).join(' ');
  return `<div class="${cls}" data-card="${card.id}"><span class="rank">${rank}</span><span class="suit">${suit}</span></div>`;
}

function wire(container, handler) {
  container.querySelectorAll('[data-card]').forEach((el) => {
    el.onclick = () => handler(el.dataset.card);
  });
}

function mySeat() { return view.seat; }
function me() { return view.players[view.seat]; }
function others() { return view.players.filter((p) => p.seat !== view.seat && !p.eliminated); }
function inBattle() {
  return !!view.battle && view.battle.participants.includes(mySeat()) && view.phase === 'battle';
}
function myTurn() { return view.turn === mySeat() && view.phase !== 'over'; }
function pendingMine() { return view.pending && view.pendingSeat === mySeat(); }

async function act(action) {
  const res = await emit('action', { action });
  if (!res?.ok) toast(res?.error ?? 'action failed');
}

function render() {
  if (!view) {
    $('lobby').style.display = 'block';
    $('game').style.display = 'none';
    $('code').textContent = roomCode || '—';
    $('status').textContent = roomCode ? 'waiting for players…' : '';
    return;
  }
  $('lobby').style.display = 'none';
  $('game').style.display = 'grid';
  $('code').textContent = roomCode;

  const self = me();
  const fighting = inBattle();
  let status = '';
  if (view.phase === 'over') {
    status = view.winner === mySeat() ? '<span class="badge-turn">you win</span>' : '<span class="badge-danger">you lost</span>';
  } else if (pendingMine()) {
    status = '<span class="badge-danger">your decision</span>';
  } else if (fighting) {
    status = '<span class="badge-turn">your battle turn</span>';
  } else if (myTurn()) {
    status = '<span class="badge-turn">your turn</span>';
  } else {
    status = `seat ${view.turn}'s turn`;
  }
  $('status').innerHTML = status;

  // opponents
  const opp = others()[0];
  if (opp) {
    $('oppTitle').innerHTML = `Seat ${opp.seat} — hand ${opp.handCount}${opp.eliminated ? ' (out)' : ''}`;
    $('oppTable').innerHTML = opp.table.length
      ? opp.table.map((t) => cardHTML(t.card, { landscape: t.landscape, clickable: canTake(opp.seat) })).join('')
      : '<span class="empty">no cards</span>';
    wire($('oppTable'), (id) => {
      if (canTake(opp.seat)) act({ t: 'TAKE', cardId: id });
    });
  }

  // my table
  $('hp').textContent = `${self.table.filter((t) => !t.landscape).length} / ${self.table.length} upright`;
  $('myTable').innerHTML = self.table.length
    ? self.table.map((t) => cardHTML(t.card, { landscape: t.landscape, clickable: canClickMyTable(t), sel: selected === t.card.id })).join('')
    : '<span class="empty">nothing set yet — place a card</span>';
  wire($('myTable'), (id) => {
    const entry = self.table.find((t) => t.card.id === id);
    if (!entry) return;
    if (view.pending?.type === 'landscape' && pendingMine() && !entry.landscape) {
      act({ t: 'CHOOSE_LANDSCAPE', cardId: id });
      return;
    }
    if (selected && entry.landscape) {
      const held = self.hand.find((c) => c.id === selected);
      if (held) { act({ t: 'HEAL', cardId: selected, targetId: id }); return; }
    }
    selected = selected === id ? null : id;
    render();
  });

  // hand
  $('handCount').textContent = `${self.hand.length}/2`;
  $('myHand').innerHTML = self.hand.length
    ? self.hand.map((c) => cardHTML(c, { clickable: true, sel: selected === c.id })).join('')
    : '<span class="empty">empty hand</span>';
  wire($('myHand'), (id) => {
    selected = selected === id ? null : id;
    render();
  });

  // boss
  $('boss').innerHTML = view.boss.length
    ? view.boss.map((t) => cardHTML(t.card, { clickable: canTakeBoss() })).join('')
    : '<span class="empty">the boss is gone</span>';
  wire($('boss'), (id) => { if (canTakeBoss()) act({ t: 'TAKE', cardId: id }); });

  // info
  $('deck').textContent = `deck ${view.deckCount}`;
  $('discard').textContent = `discard ${view.discardCount}`;
  $('battlePill').textContent = view.battle
    ? `battle: seats ${view.battle.participants.join(', ')}`
    : 'no battle';
  $('discardTop').innerHTML = view.discardTop ? cardHTML(view.discardTop) : '';

  // actions
  const held = self.hand.find((c) => c.id === selected);
  const placeable = held && (held.kind === 'num' || held.kind === 'face');
  const buttons = [];

  if (view.pending && pendingMine() && view.pending.type === 'revive') {
    buttons.push(`<button id="reviveYes">Use joker — revive</button>`);
    buttons.push(`<button id="reviveNo">Accept defeat</button>`);
  }
  if (view.pending && pendingMine() && view.pending.type === 'take') {
    buttons.push(`<button id="skipTake">Skip taking a card</button>`);
  }
  if (view.pending && pendingMine() && view.pending.type === 'bossTake') {
    buttons.push(`<button id="skipTake">Skip taking a card</button>`);
  }

  if (!view.pending && myTurn() && !fighting) {
    buttons.push(`<button id="draw" ${self.hand.length >= 2 ? 'disabled' : ''}>Draw</button>`);
    buttons.push(`<button id="place" ${!placeable || self.table.length >= 4 ? 'disabled' : ''}>Place</button>`);
    buttons.push(`<button id="discardDraw" ${!held ? 'disabled' : ''}>Discard & draw</button>`);
    buttons.push(`<button id="chBoss" ${!held || view.boss.length === 0 || view.battle ? 'disabled' : ''}>Challenge boss</button>`);
    buttons.push(`<button id="chPlayer" ${!held || view.battle || others().length === 0 ? 'disabled' : ''}>Challenge player</button>`);
    buttons.push(`<button id="join" ${!view.battle || view.battle.participants.includes(mySeat()) || self.hand.length < 2 ? 'disabled' : ''}>Join battle</button>`);
  }
  if (!view.pending && fighting) {
    buttons.push(`<button id="exchange">Fight (exchange)</button>`);
  }
  $('actions').innerHTML = buttons.join(' ');

  if ($('draw')) $('draw').onclick = () => act({ t: 'DRAW' });
  if ($('place')) $('place').onclick = () => act({ t: 'PLACE', cardId: selected });
  if ($('discardDraw')) $('discardDraw').onclick = () => act({ t: 'DISCARD_DRAW', cardId: selected });
  if ($('chBoss')) $('chBoss').onclick = () => act({ t: 'CHALLENGE_BOSS', cardId: selected });
  if ($('chPlayer')) $('chPlayer').onclick = () => {
    const target = targetSeat ?? others()[0]?.seat;
    if (target == null) return;
    act({ t: 'CHALLENGE_PLAYER', cardId: selected, target });
  };
  if ($('join')) $('join').onclick = () => act({ t: 'JOIN_BATTLE', cardIds: [self.hand[0].id, self.hand[1].id] });
  if ($('exchange')) $('exchange').onclick = () => {
    const foes = view.battle.participants.filter((s) => s !== mySeat());
    const target = targetSeat != null && foes.includes(targetSeat) ? targetSeat : foes[0];
    act({ t: 'EXCHANGE', target });
  };
  if ($('reviveYes')) $('reviveYes').onclick = () => act({ t: 'REVIVE', yes: true });
  if ($('reviveNo')) $('reviveNo').onclick = () => act({ t: 'REVIVE', yes: false });
  if ($('skipTake')) $('skipTake').onclick = () => act({ t: 'TAKE', cardId: null });

  // prompts
  const prompts = [];
  if (view.pending && pendingMine()) {
    const p = view.pending;
    if (p.type === 'landscape') prompts.push(`Pick ${p.count} of your cards to turn landscape.`);
    if (p.type === 'take') prompts.push(`You won — click one of seat ${p.loser}'s cards to take it.`);
    if (p.type === 'bossTake') prompts.push('You beat the boss — click one of its cards to take it.');
    if (p.type === 'revive') prompts.push('You were defeated. Use a joker to revive?');
  } else if (view.pending) {
    prompts.push(`Waiting on seat ${view.pendingSeat}…`);
  } else if (fighting) {
    prompts.push('Your turn in the battle: fight, or heal a landscape card by selecting a hand card and clicking your damaged card.');
  } else if (myTurn()) {
    prompts.push(selected ? `Selected ${selected}.` : 'Select a card to challenge, place, discard, or heal.');
  }
  $('prompt').innerHTML = prompts.map((p) => `<span class="pill">${p}</span>`).join(' ');

  renderDice();
  $('log').textContent = view.log.join('\n');
  $('log').scrollTop = $('log').scrollHeight;

  function canTake(loserSeat) {
    return view.pending?.type === 'take' && pendingMine() && view.pending.loser === loserSeat;
  }
  function canTakeBoss() {
    return view.pending?.type === 'bossTake' && pendingMine();
  }
  function canClickMyTable(t) {
    if (view.pending?.type === 'landscape' && pendingMine() && !t.landscape) return true;
    return !!selected && t.landscape;
  }
}

function diceBox(label, d1, d2, suits, state) {
  const cls = state === 'win' ? 'diceBox win' : state === 'lose' ? 'diceBox lose' : 'diceBox';
  const suitTxt = !suits || suits.length === 0
    ? 'no activation'
    : suits.map((x) => `<span class="suit">${SUIT[x]}</span>`).join(' ');
  return `<div class="${cls}">
    <div class="diceLabel">${label}</div>
    <div class="diceRow"><span class="die">${DIE[d1]}</span><span class="die">${DIE[d2]}</span></div>
    <div class="diceSum">${d1 + d2} · ${suitTxt}</div>
  </div>`;
}

function renderDice() {
  const ex = view?.lastExchange;
  const section = $('diceSection');
  if (!ex) { section.style.display = 'none'; return; }
  section.style.display = 'block';
  if (ex.id === shownExchange) return;
  shownExchange = ex.id;

  const labelA = ex.aSeat === view.seat ? 'You' : `Seat ${ex.aSeat}`;
  const labelB = ex.bSeat === 'boss' ? 'Resource enemy'
    : ex.bSeat === view.seat ? 'You' : `Seat ${ex.bSeat}`;

  clearInterval(diceTimer);
  let frame = 0;
  $('diceOutcome').textContent = 'rolling…';
  diceTimer = setInterval(() => {
    frame += 1;
    if (frame < 11) {
      $('dicePanel').innerHTML =
        diceBox(labelA, rnd(), rnd(), null) + diceBox(labelB, rnd(), rnd(), null);
      return;
    }
    clearInterval(diceTimer);
    const aWin = ex.outcome === 'a' ? 'win' : ex.outcome === 'draw' ? '' : 'lose';
    const bWin = ex.outcome === 'b' ? 'win' : ex.outcome === 'draw' ? '' : 'lose';
    $('dicePanel').innerHTML =
      diceBox(labelA, ex.aDice[0], ex.aDice[1], ex.aSuits, aWin) +
      diceBox(labelB, ex.bDice[0], ex.bDice[1], ex.bSuits, bWin);
    $('diceOutcome').textContent =
      ex.outcome === 'draw'
        ? 'No winner — the battle continues.'
        : `${ex.outcome === 'a' ? labelA : labelB} lands the hit.`;
  }, 55);
}

socket.on('connect', async () => {
  if (roomCode) {
    const res = await emit('room:join', { code: roomCode, guestId: guestId() });
    if (res?.ok) { view = res.state ?? view; render(); }
  }
});
socket.on('state', (v) => { view = v; selected = null; render(); });

$('create').onclick = async () => {
  const res = await emit('room:create', { capacity: 2, guestId: guestId() });
  if (!res?.ok) return toast(res?.error ?? 'could not create');
  roomCode = res.code;
  render();
};
$('join').onclick = async () => {
  const code = $('joinCode').value.trim().toUpperCase();
  if (!code) return toast('enter a room code');
  const res = await emit('room:join', { code, guestId: guestId() });
  if (!res?.ok) return toast(res.error);
  roomCode = res.code;
  view = res.state ?? null;
  render();
};

render();
