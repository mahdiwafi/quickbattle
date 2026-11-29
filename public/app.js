const socket = io();
let view = null;
let roomCode = null;
let selected = null;
let targetSeat = null;
let replacing = false;
let toastTimer = null;
let shownExchange = -1;
let healFor = null;
let jokerMode = null;
let takeCard = null;
let diceTimer = null;

const $ = (id) => document.getElementById(id);
const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
const RED = new Set(['H', 'D']);
const DIE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const rnd = () => 1 + Math.floor(Math.random() * 6);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function guestId() {
  // sessionStorage is per-tab: two tabs are two players, a refresh keeps the seat.
  let id = sessionStorage.getItem('qb-guest');
  if (!id) {
    id = 'g-' + Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem('qb-guest', id);
  }
  return id;
}

function playerName() {
  const value = $('playerName').value.trim().slice(0, 16);
  if (value) sessionStorage.setItem('qb-name', value);
  return value || sessionStorage.getItem('qb-name') || '';
}

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

const emit = (event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));

function cardHTML(card, opts = {}) {
  const { landscape = false, clickable = false, sel = false, healable = false, locked = false, size = '' } = opts;
  const red = (card.suit && RED.has(card.suit)) || card.color === 'red' ? ' red' : '';
  const rank = card.kind === 'joker' ? '★' : card.rank;
  const suit = card.suit ? SUIT[card.suit] : '';
  const cls = ['card', red, size, clickable ? 'clickable' : '', landscape ? 'landscape' : '',
               sel ? 'selected' : '', healable ? 'healable' : '', locked ? 'locked' : ''].filter(Boolean).join(' ');
  const lock = locked ? '<span class="lockBadge">🔒</span>' : '';
  return `<div class="${cls}" data-card="${card.id}">${lock}<span class="rank">${rank}</span><span class="suit">${suit}</span></div>`;
}

const mySeat = () => view.seat;
const me = () => view.players[view.seat];
const others = () => view.players.filter((p) => p.seat !== view.seat);
const inBattle = () => !!view.battle && view.battle.participants.includes(view.seat);
const myTurn = () => view.turn === view.seat && view.phase !== 'over';
const pendingMine = () => !!view.pending && view.pendingSeat === view.seat;
const canTake = (seat) => pendingMine() && view.pending?.type === 'take' && view.pending.loser === seat;
const canTakeBoss = () => pendingMine() && view.pending?.type === 'bossTake';
const nameOf = (seat) => {
  if (seat == null) return 'another player';
  const p = view.players.find((x) => x.seat === seat);
  return p?.name || `Seat ${seat}`;
};

async function act(action) {
  const res = await emit('action', { action });
  if (!res?.ok) toast(res?.error ?? 'action failed');
}

function targetSelect(seats) {
  if (seats.length < 2) return '';
  return `<select id="targetSel">${seats
    .map((s) => `<option value="${s}" ${s === targetSeat ? 'selected' : ''}>${esc(nameOf(s))}</option>`)
    .join('')}</select>`;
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
  const foes = view.battle ? view.battle.participants.filter((s) => s !== view.seat) : [];

  let status;
  if (view.phase === 'over') {
    status = view.winner === view.seat
      ? '<span class="badge-turn">you win</span>'
      : `<span class="badge-danger">${esc(nameOf(view.winner))} wins</span>`;
  } else if (pendingMine()) {
    status = '<span class="badge-danger">your decision</span>';
  } else if (myTurn() && fighting) {
    status = '<span class="badge-turn">your battle turn</span>';
  } else if (myTurn()) {
    status = '<span class="badge-turn">your turn</span>';
  } else {
    status = `<span class="pill ${view.phase === 'battle' ? 'turn' : ''}">${esc(nameOf(view.turn))} — ${view.phase}</span>`;
  }
  $('status').innerHTML = status;

  // ---- whose turn is it: highlight the table and your hand ----
  const myMove = myTurn() && !view.pending;
  const myDecision = pendingMine();
  $('felt').classList.toggle('yourTurn', myMove);
  $('felt').classList.toggle('decision', myDecision);
  $('handBar').classList.toggle('yourTurn', myMove);
  $('handBar').classList.toggle('decision', myDecision);

  // ---- seats around the felt ----
  const opps = others();
  const n = opps.length;
  $('seats').innerHTML = opps.map((p, i) => {
    const angle = Math.PI - ((i + 0.5) * Math.PI) / Math.max(n, 1);
    const left = 50 + 40 * Math.cos(angle);
    const top = 50 - 34 * Math.sin(angle);
    const turn = view.turn === p.seat && view.phase !== 'over';
    const joker = self.hand.find((c) => c.id === jokerMode);
    const cards = p.table.length
      ? p.table.map((t) => cardHTML(t.card, {
          landscape: t.landscape,
          locked: !!t.locked,
          clickable: canTake(p.seat) || (!!joker && !t.landscape && t.card.color === joker.color),
          size: 'sm',
        })).join('')
      : '<span class="empty">—</span>';
    return `<div class="seat ${turn ? 'isTurn' : ''} ${p.eliminated ? 'isOut' : ''}" style="left:${left}%;top:${top}%">
      <div class="seatName">${esc(p.name || `Seat ${p.seat}`)}${p.shielded ? ' 🛡' : ''}</div>
      <div class="seatMeta">hand ${p.handCount}${p.eliminated ? ' · out' : ''}</div>
      <div class="row seatCards">${cards}</div>
    </div>`;
  }).join('');

  $('seats').querySelectorAll('.seat').forEach((el, i) => {
    const seat = opps[i].seat;
    el.querySelectorAll('[data-card]').forEach((c) => {
      c.onclick = () => {
        if (jokerMode) {
          act({ t: 'JOKER_STRIKE', jokerId: jokerMode, targetSeat: seat, targetId: c.dataset.card });
          jokerMode = null;
          return;
        }
        if (canTake(seat)) {
          const full = self.table.length >= 4 && self.hand.length >= 2;
          if (full) { takeCard = c.dataset.card; render(); return; }
          act({ t: 'TAKE', cardId: c.dataset.card });
        }
      };
    });
  });

  // ---- your seat at the bottom ----
  const hpNow = self.table.filter((t) => !t.landscape).length;
  $('youName').innerHTML = `${esc(self.name || 'You')} <span class="muted">· ${hpNow}/${self.table.length} upright · seat ${view.seat}</span>`;

  const canHeal = (t) => {
    if (!t.landscape) return false;
    if (t.locked) {
      const canRepair = self.hand.some((c) =>
        (c.suit && c.suit === t.card.suit) || (c.kind === 'joker' && c.color === t.card.color));
      if (view.battle) return canRepair;
      return canRepair && myTurn() && view.phase === 'draw';
    }
    if (!view.battle) return false;
    const pool = selected ? self.hand.filter((c) => c.id === selected) : self.hand;
    return pool.some((c) => c.suit && c.suit === t.card.suit);
  };
  const healOptions = (t) => self.hand.filter((c) => t.locked
    ? (c.suit && c.suit === t.card.suit) || (c.kind === 'joker' && c.color === t.card.color)
    : (c.suit && c.suit === t.card.suit));
  const pickerHTML = (t) => {
    const opts = healOptions(t);
    if (!opts.length) return '';
    return `<div class="healPicker">${opts
      .map((c) => `<button class="healOpt" data-heal="${c.id}">${c.kind === 'joker' ? '★' : c.rank}${c.suit ? SUIT[c.suit] : ''}</button>`)
      .join('')}</div>`;
  };

  $('myTable').innerHTML = self.table.length
    ? self.table.map((t) => {
        const card = cardHTML(t.card, {
          landscape: t.landscape,
          locked: !!t.locked,
          clickable: true,
          sel: selected === t.card.id,
          healable: canHeal(t),
        });
        const showHeal = canHeal(t) || healFor === t.card.id;
        if (!showHeal) return card;
        const picker = healFor === t.card.id ? pickerHTML(t) : '';
        return `<div class="cardWrap">${card}<button class="cardHeal" data-heal-for="${t.card.id}">heal</button>${picker}</div>`;
      }).join('')
    : '<span class="empty">nothing set yet — place a card</span>';

  $('myTable').querySelectorAll('[data-heal]').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      act({ t: 'HEAL', cardId: b.dataset.heal, targetId: healFor });
      healFor = null;
    };
  });
  $('myTable').querySelectorAll('[data-card]').forEach((el) => {
    el.ondragover = (ev) => { ev.preventDefault(); };
    el.ondrop = (ev) => {
      ev.preventDefault();
      const id = ev.dataTransfer?.getData('text/plain');
      if (id) { act({ t: 'HEAL', cardId: id, targetId: el.dataset.card }); healFor = null; }
    };
  });
  $('myTable').querySelectorAll('.cardHeal').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      healFor = healFor === b.dataset.healFor ? null : b.dataset.healFor;
      render();
    };
  });
  $('myTable').querySelectorAll('[data-card]').forEach((el) => {
    el.onclick = () => {
      const entry = self.table.find((t) => t.card.id === el.dataset.card);
      if (!entry) return;
      if (takeCard) {
        act({ t: 'TAKE', cardId: takeCard, replaceId: el.dataset.card });
        takeCard = null;
        return;
      }
      if (replacing && selected) {
        act({ t: 'PLACE', cardId: selected, replaceId: el.dataset.card });
        replacing = false;
        return;
      }
      if (view.pending?.type === 'landscape' && pendingMine() && !entry.landscape) {
        act({ t: 'CHOOSE_LANDSCAPE', cardId: el.dataset.card });
        return;
      }
      if (entry.landscape && view.battle && !view.pending) {
        healFor = healFor === el.dataset.card ? null : el.dataset.card;
        render();
        return;
      }
      if (view.pending?.type === 'brace' && pendingMine() && selected && self.table.length >= 4) {
        act({ t: 'BRACE', cardId: selected, replaceId: el.dataset.card });
        return;
      }
      selected = selected === el.dataset.card ? null : el.dataset.card;
      render();
    };
  });

  // ---- hand ----
  $('handCount').textContent = `${self.hand.length}/2`;
  $('myHand').innerHTML = self.hand.length
    ? self.hand.map((c) => cardHTML(c, { clickable: true, sel: selected === c.id })).join('')
    : '<span class="empty">empty hand</span>';
  $('myHand').querySelectorAll('[data-card]').forEach((el) => {
    el.draggable = true;
    el.ondragstart = (ev) => { ev.dataTransfer?.setData('text/plain', el.dataset.card); };
    el.onclick = () => {
      selected = selected === el.dataset.card ? null : el.dataset.card;
      replacing = false;
      render();
    };
  });

  // ---- centre ----
  $('boss').innerHTML = view.boss.length
    ? view.boss.map((t) => cardHTML(t.card, { clickable: canTakeBoss() })).join('')
    : '<span class="empty">the boss is gone</span>';
  $('boss').querySelectorAll('[data-card]').forEach((el) => {
    el.onclick = () => {
      if (!canTakeBoss()) return;
      const full = self.table.length >= 4 && self.hand.length >= 2;
      if (full) { takeCard = el.dataset.card; render(); return; }
      act({ t: 'TAKE', cardId: el.dataset.card });
    };
  });
  $('deck').textContent = `deck ${view.deckCount}`;
  $('discard').textContent = `discard ${view.discardCount}`;
  $('battlePill').textContent = view.battle
    ? `battle: ${view.battle.participants.map((s) => esc(nameOf(s))).join(', ')}`
    : 'no battle';

  // ---- actions ----
  const held = self.hand.find((c) => c.id === selected);
  const placeable = !!held && (held.kind === 'num' || held.kind === 'face');
  const count = (p) => p.table.length;
  const eligible = others().filter(
    (p) => !p.eliminated && !p.shielded && Math.abs(count(self) - count(p)) <= 1,
  );
  const aliveOthers = eligible.map((p) => p.seat);
  const buttons = [];

  if (pendingMine() && view.pending.type === 'revive') {
    buttons.push('<button id="reviveYes">Use joker — revive</button>');
    buttons.push('<button id="reviveNo">Accept defeat</button>');
  }
  if (pendingMine() && (view.pending.type === 'take' || view.pending.type === 'bossTake')) {
    buttons.push('<button id="skipTake">Skip taking a card</button>');
  }
  if (!view.pending && myTurn() && !view.battle && view.phase === 'draw') {
    for (const j of self.hand.filter((c) => c.kind === 'joker')) {
      const hits = others().filter((p) =>
        !p.eliminated &&
        p.table.filter((t) => !t.landscape).length >= 2 &&
        p.table.some((t) => !t.landscape && t.card.color === j.color));
      if (hits.length) {
        buttons.push(`<button data-joker="${j.id}">Joker (${j.color}) — disable a card</button>`);
      }
    }
  }
  if (healFor && view.battle) {
    const target = self.table.find((t) => t.card.id === healFor);
    const options = target
      ? self.hand.filter((c) => target.locked
          ? (c.suit && c.suit === target.card.suit) || (c.kind === 'joker' && c.color === target.card.color)
          : (c.suit && c.suit === target.card.suit))
      : [];
    buttons.push('<button id="healCancel">Cancel heal</button>');
    for (const c of options) {
      buttons.push(`<button data-heal="${c.id}">Heal with ${c.rank}${SUIT[c.suit]}</button>`);
    }
  }
  if (pendingMine() && view.pending.type === 'brace') {
    buttons.push(`<button id="bracePlace" ${!placeable || self.table.length >= 4 ? 'disabled' : ''}>Place from hand</button>`);
    buttons.push('<button id="braceDone">Done</button>');
  }

  if (!view.pending && myTurn() && !fighting) {
    buttons.push(`<button id="draw" ${self.hand.length >= 2 ? 'disabled' : ''}>Draw</button>`);
    buttons.push(`<button id="place" ${!placeable ? 'disabled' : ''}>${self.table.length >= 4 ? 'Replace card' : 'Place'}</button>`);
    buttons.push(`<button id="discardDraw" ${!held ? 'disabled' : ''}>Discard & draw</button>`);
    buttons.push(`<button id="chBoss" ${!held || view.boss.length === 0 || view.battle ? 'disabled' : ''}>Challenge boss</button>`);
    if (!view.battle && held && aliveOthers.length) {
      const chosen = aliveOthers.includes(targetSeat) ? targetSeat : aliveOthers[0];
      buttons.push(`<span class="pill">challenge</span>`);
      buttons.push(targetSelect(aliveOthers));
      buttons.push(`<button id="chPlayer">Challenge ${esc(nameOf(chosen))}</button>`);
    }
    buttons.push(`<button id="join" ${!view.battle || fighting || self.hand.length < 2 ? 'disabled' : ''}>Join battle</button>`);
    if (view.battle && !fighting && self.hand.length < 2) {
      buttons.push('<span class="pill">join needs 2 cards in hand</span>');
    }
  }

  if (!view.pending && myTurn() && fighting && foes.length > 1) {
    buttons.push(targetSelect(foes));
  }

  $('actions').innerHTML = buttons.join(' ');

  if ($('targetSel')) {
    targetSeat = Number($('targetSel').value);
    $('targetSel').onchange = (e) => { targetSeat = Number(e.target.value); render(); };
  }
  if ($('draw')) $('draw').onclick = () => act({ t: 'DRAW' });
  if ($('place')) $('place').onclick = () => {
    if (self.table.length >= 4) { replacing = true; render(); return; }
    act({ t: 'PLACE', cardId: selected });
  };
  if ($('discardDraw')) $('discardDraw').onclick = () => act({ t: 'DISCARD_DRAW', cardId: selected });
  if ($('chBoss')) $('chBoss').onclick = () => act({ t: 'CHALLENGE_BOSS', cardId: selected });
  if ($('chPlayer')) $('chPlayer').onclick = () => {
    const target = aliveOthers.includes(targetSeat) ? targetSeat : aliveOthers[0];
    if (target != null) act({ t: 'CHALLENGE_PLAYER', cardId: selected, target });
  };
  if ($('join')) $('join').onclick = () => act({ t: 'JOIN_BATTLE', cardIds: [self.hand[0].id, self.hand[1].id] });
  if ($('reviveYes')) $('reviveYes').onclick = () => act({ t: 'REVIVE', yes: true });
  if ($('reviveNo')) $('reviveNo').onclick = () => act({ t: 'REVIVE', yes: false });
  if ($('skipTake')) $('skipTake').onclick = () => act({ t: 'TAKE', cardId: null });
  if ($('bracePlace')) $('bracePlace').onclick = () => act({ t: 'BRACE', cardId: selected });
  if ($('braceDone')) $('braceDone').onclick = () => act({ t: 'DONE_BRACING' });
  if ($('healCancel')) $('healCancel').onclick = () => { healFor = null; render(); };
  $('actions').querySelectorAll('[data-joker]').forEach((b) => {
    b.onclick = () => { jokerMode = jokerMode === b.dataset.joker ? null : b.dataset.joker; render(); };
  });
  $('actions').querySelectorAll('[data-heal]').forEach((b) => {
    b.onclick = () => {
      act({ t: 'HEAL', cardId: b.dataset.heal, targetId: healFor });
      healFor = null;
    };
  });

  // ---- prompts ----
  const prompts = [];
  if (takeCard) {
    prompts.push('Your hand is full — click one of your table cards to replace it with the card you took.');
  }
  if (jokerMode) {
    prompts.push('Click an opponent card of the same colour to disable it.');
  }
  if (healFor) {
    prompts.push('Pick one of the cards under the button, or drag a hand card onto it.');
  }
  if (view.pending && view.pendingSeat == null) {
    prompts.push('Resolving…');
  }
  if (view.pending && pendingMine()) {
    const p = view.pending;
    if (p.type === 'landscape') prompts.push(`Pick ${p.count} of your cards to turn landscape.`);
    if (p.type === 'take') prompts.push(`Click a card of ${esc(nameOf(p.loser))} to take it.`);
    if (p.type === 'bossTake') prompts.push('Click a boss card to take it.');
    if (p.type === 'revive') prompts.push('You were defeated — revive with a joker?');
    if (p.type === 'brace') prompts.push(self.table.length >= 4
      ? 'You were challenged — select a hand card and click a table card to replace it, then Done.'
      : 'You were challenged — place cards from your hand, then Done.');
  } else if (view.pending) {
    prompts.push(`Waiting on ${esc(nameOf(view.pendingSeat))}…`);
  } else if (replacing) {
    prompts.push('Click one of your table cards to replace it.');
  } else if (myTurn() && fighting) {
    prompts.push('Your battle turn — rolling automatically. Click a green card to heal it.');
  } else if (myTurn()) {
    const blocked = !view.battle && held && others().filter((p) => !p.eliminated).length > 0 && aliveOthers.length === 0;
    prompts.push(blocked
      ? 'No legal challenge target: table-card difference must be at most 1.'
      : selected ? `Selected ${selected}.` : 'Select a hand card to place, discard, or challenge.');
  }
  $('prompt').innerHTML = prompts.map((p) => `<span class="pill">${p}</span>`).join(' ');

  renderRolls();
  renderOdds();
  maybeAutoRoll();
  let lastTurn = null;
  $('log').innerHTML = view.log.map((entry) => {
    const e = typeof entry === 'string' ? { turn: 0, actor: null, text: entry } : entry;
    let head = '';
    if (e.turn !== lastTurn) {
      lastTurn = e.turn;
      head = `<div class="logTurn">Turn ${e.turn}${e.actor != null ? ` · ${esc(nameOf(e.actor))}` : ''}</div>`;
    }
    return head + `<div class="logLine ${logClass(e.text)}">${humaniseLog(e.text)}</div>`;
  }).join('');
  $('log').scrollTop = $('log').scrollHeight;
}

function humaniseLog(line) {
  // legacy lines may still carry a raw JSON outcome; turn it into words
  const jsonStart = line.indexOf('{');
  if (jsonStart >= 0) {
    const head = line.slice(0, jsonStart).replace(/[:\s]+$/, '');
    let tail = '';
    try {
      const out = JSON.parse(line.slice(jsonStart));
      tail = out.kind === 'draw' ? ' — no effect' : ` — ${out.winner === 'a' ? 'first' : 'second'} roll wins`;
    } catch {
      tail = '';
    }
    return `${esc(head).replace(/seat (\d+)/g, (_, n) => esc(nameOf(Number(n))))}${esc(tail)}`;
  }
  return line.replace(/seat (\d+)/g, (_, n) => esc(nameOf(Number(n))));
}

function logClass(line) {
  if (/defeated|eliminated|landscape/.test(line)) return 'bad';
  if (/revives|heals/.test(line)) return 'good';
  if (/challenges|joins the battle|braces/.test(line)) return 'info';
  if (/battle finished/.test(line)) return 'note';
  return '';
}

const ODDS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };

function renderOdds() {
  const self = me();
  const mine = new Set(
    self.table.filter((t) => !t.landscape && t.card.value != null).map((t) => t.card.value),
  );
  const ways = [...mine].reduce((n, v) => n + (ODDS[v] ?? 0), 0);
  $('oddsChance').textContent = mine.size
    ? `${ways}/36 · ${Math.round((ways / 36) * 100)}%`
    : 'no cards';
  $('odds').innerHTML = Object.entries(ODDS).map(([v, c]) => {
    const hit = mine.has(Number(v)) ? 'hit' : '';
    return `<div class="col">
      <div class="bar ${hit}" style="height:${Math.round((c / 6) * 100)}%" title="${c}/36"></div>
      <div class="lbl ${hit}">${v}</div>
    </div>`;
  }).join('');
}

function sideLabel(ex, side) {
  const seat = side === 'a' ? ex.aSeat : ex.bSeat;
  if (seat === 'boss') return 'Resource enemy';
  return seat === view.seat ? 'You' : nameOf(seat);
}

function rollRow(label, d1, d2, suits, state) {
  const cls = state === 'win' ? 'rollRow win' : state === 'lose' ? 'rollRow lose' : 'rollRow';
  const suitTxt = !suits || !suits.length ? '—' : suits.map((x) => SUIT[x]).join(' ');
  return `<div class="${cls}">
    <span class="who">${esc(label)}</span>
    <span class="dice">${DIE[d1]}${DIE[d2]}</span>
    <span class="total">${d1 + d2}</span>
    <span class="suit">${suitTxt}</span>
  </div>`;
}

function historyEntry(h) {
  const side = (tag) => {
    const seat = tag === 'a' ? h.aSeat : h.bSeat;
    const label = seat === 'boss' ? 'Enemy' : seat === view.seat ? 'You' : nameOf(seat);
    const d = tag === 'a' ? h.aDice : h.bDice;
    const suits = tag === 'a' ? h.aSuits : h.bSuits;
    const suitTxt = !suits || !suits.length ? '—' : suits.map((x) => SUIT[x]).join(' ');
    return {
      label,
      text: `${esc(label)} ${d[0]}+${d[1]}=${d[0] + d[1]} ${suitTxt}`,
      won: h.outcome === tag,
    };
  };
  const a = side('a');
  const b = side('b');
  if (h.kind === 'boss') {
    const res = h.outcome === 'draw' ? 'no effect' : `${h.outcome === 'a' ? a.label : b.label} hits`;
    return `<div class="${h.outcome === 'draw' ? 'miss' : 'hit'}">${a.text} vs ${b.text} → ${esc(res)}</div>`;
  }
  return `<div class="${a.won ? 'hit' : 'miss'}">${a.text}${a.won ? ' ✓' : ''}</div>` +
         `<div class="${b.won ? 'hit' : 'miss'}">${b.text}${b.won ? ' ✓' : ''}</div>`;
}

function renderRolls() {
  const history = view.exchanges ?? [];
  const section = $('diceSection');
  if (!history.length) { section.style.display = 'none'; return; }
  section.style.display = 'block';

  $('rollHistory').innerHTML = [...history].reverse().map(historyEntry).join('');

  const ex = view.lastExchange;
  if (!ex || ex.id === shownExchange) return;
  shownExchange = ex.id;

  const labelA = sideLabel(ex, 'a');
  const labelB = sideLabel(ex, 'b');
  clearInterval(diceTimer);
  let frame = 0;
  $('diceOutcome').textContent = 'rolling…';
  diceTimer = setInterval(() => {
    frame += 1;
    if (frame < 11) {
      $('rollBox').innerHTML = rollRow(labelA, rnd(), rnd(), null) + rollRow(labelB, rnd(), rnd(), null);
      return;
    }
    clearInterval(diceTimer);
    const aState = ex.outcome === 'a' ? 'win' : ex.outcome === 'draw' ? '' : 'lose';
    const bState = ex.outcome === 'b' ? 'win' : ex.outcome === 'draw' ? '' : 'lose';
    $('rollBox').innerHTML =
      rollRow(labelA, ex.aDice[0], ex.aDice[1], ex.aSuits, aState) +
      rollRow(labelB, ex.bDice[0], ex.bDice[1], ex.bSuits, bState);
    $('diceOutcome').textContent = ex.outcome === 'draw'
      ? 'No winner — the battle continues.'
      : `${ex.outcome === 'a' ? labelA : labelB} lands the hit.`;
  }, 55);
}

/* Battle turns roll themselves: no Fight button. If nothing happens the
 * second exchange follows, so both rolls land in the history. */
let autoTimer = null;
function maybeAutoRoll() {
  if (autoTimer) return;
  if (!view || view.pending || view.phase !== 'battle') return;
  if (!inBattle() || !myTurn()) return;
  autoTimer = setTimeout(() => {
    autoTimer = null;
    if (!view || view.pending || view.phase !== 'battle') return;
    if (!inBattle() || !myTurn()) return;
    const foes = view.battle.participants.filter((s) => s !== view.seat);
    if (!foes.length) return;
    const target = foes.includes(targetSeat) ? targetSeat : foes[0];
    act({ t: 'EXCHANGE', target });
  }, 1400);
}

let loadedBuild = null;
async function syncBuild() {
  try {
    const res = await fetch('/version');
    const v = await res.json();
    if (loadedBuild && v.build !== loadedBuild) { location.reload(); return; }
    loadedBuild = v.build;
    $('build').textContent = `build ${v.build}`;
  } catch { /* offline */ }
}
syncBuild();
setInterval(syncBuild, 25000);
socket.on('connect', syncBuild);

socket.on('connect', async () => {
  if (roomCode) {
    const res = await emit('room:join', { code: roomCode, guestId: guestId(), name: playerName() });
    if (res?.ok) { view = res.state ?? view; render(); }
  }
});
socket.on('state', (v) => { view = v; selected = null; replacing = false; healFor = null; jokerMode = null; takeCard = null; render(); });

$('playerName').value = sessionStorage.getItem('qb-name') ?? '';

$('create').onclick = async () => {
  const capacity = Number($('capacity').value);
  const res = await emit('room:create', {
    capacity,
    guestId: guestId(),
    name: playerName(),
  });
  if (!res?.ok) return toast(res?.error ?? 'could not create');
  roomCode = res.code;
  render();
};
$('join').onclick = async () => {
  const code = $('joinCode').value.trim().toUpperCase();
  if (!code) return toast('enter a room code');
  const res = await emit('room:join', { code, guestId: guestId(), name: playerName() });
  if (!res?.ok) return toast(res.error);
  roomCode = res.code;
  view = res.state ?? null;
  render();
};

render();
