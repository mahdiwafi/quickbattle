import test from 'node:test';
import assert from 'node:assert/strict';

/* --- a DOM small enough for app.js, big enough to render one frame --- */
function fakeEl() {
  const el: Record<string, unknown> = {
    innerHTML: '', textContent: '', value: '', style: {}, dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    querySelectorAll: () => [],
    querySelector: () => null,
    onclick: null, onchange: null, ondragover: null, ondrop: null, ondragstart: null,
    draggable: false, scrollTop: 0, scrollHeight: 0,
  };
  return el;
}
const elements = new Map<string, any>();
const g = globalThis as any;
g.document = {
  getElementById(id: string) {
    if (!elements.has(id)) elements.set(id, fakeEl());
    return elements.get(id);
  },
  querySelectorAll: () => [],
};
g.sessionStorage = { getItem: () => null, setItem: () => {} };
g.io = () => ({ connected: true, on: () => {}, emit: () => {} });
g.fetch = async () => ({ json: async () => ({ build: 'test' }) });
g.setInterval = () => 0;
g.clearInterval = () => {};
g.location = { reload: () => {} };

const app = await import('../public/app.js');
const { createGame } = await import('../src/state.ts');
const { viewFor } = await import('../src/server/views.ts');
const { reduce } = await import('../src/reduce.ts');
const { buildDeck } = await import('../src/cards.ts');

const deck = buildDeck();
const card = (id: string) => deck.find((c) => c.id === id)!;

test('renders a fresh game without throwing', () => {
  const state = createGame('client-test', 3);
  app.__setView(viewFor(state, 0, ['Ana', 'Ben', 'Cleo']));
  assert.match(String(elements.get('status').innerHTML), /your turn|turn/i);
  assert.match(String(elements.get('youName').innerHTML), /Ana/);
  assert.ok(String(elements.get('odds').innerHTML).includes('7'));
});

test('renders a battle, a pending decision and a log', () => {
  let state = createGame('client-test-2', 2);
  state.players[0].hand = [card('S2'), card('H3')];
  state.players[0].table = [{ card: card('D3'), landscape: false }];
  state.players[1].table = [{ card: card('C4'), landscape: false }];
  state = reduce(state, { t: 'CHALLENGE_PLAYER', cardId: 'S2', target: 1 }, 0);
  app.__setView(viewFor(state, 1, ['Ana', 'Ben']));
  assert.match(String(elements.get('prompt').innerHTML), /challenged|place|done/i);
  assert.ok(String(elements.get('log').innerHTML).includes('Ana'));

  const done = reduce(state, { t: 'DONE_BRACING' }, 1);
  app.__setView(viewFor(done, 1, ['Ana', 'Ben']));
  assert.match(String(elements.get('status').innerHTML), /battle/i);
});

test('renders an ended game', () => {
  const state = createGame('client-test-3', 2);
  state.phase = 'over';
  state.winner = 0;
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));
  assert.match(String(elements.get('status').innerHTML), /win|lost|wins/i);
});

const view = (state: any, seat = 0) => viewFor(state, seat, ['Ana', 'Ben', 'Cleo', 'Dee']);

test('renders every pending prompt without throwing', () => {
  const base = createGame('client-pendings', 3);
  const cases = [
    { type: 'landscape', seat: 0, count: 1, by: 1 },
    { type: 'take', winner: 0, loser: 1 },
    { type: 'bossTake', seat: 0 },
    { type: 'revive', seat: 0 },
    { type: 'brace', seat: 0 },
  ];
  for (const pending of cases) {
    const state = structuredClone(base);
    state.pending = [pending as never];
    state.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
    assert.doesNotThrow(() => app.__setView(view(state)), `pending ${pending.type}`);
    assert.ok(String(elements.get('prompt').innerHTML).length > 0, `prompt for ${pending.type}`);
  }
});

test('renders a three-way battle with a target picker', () => {
  const state = createGame('client-battle', 4);
  state.battle = { kind: 'player', participants: [0, 1, 2], initiator: 0, status: 'halted' };
  state.phase = 'battle';
  state.turn = 0;
  state.exchangesLeft = 2;
  assert.doesNotThrow(() => app.__setView(view(state)));
  assert.match(String(elements.get('status').innerHTML), /battle/i);
});

test('renders locked cards and the heal affordances', () => {
  const state = createGame('client-locked', 2);
  state.players[0].hand = [card('H5'), card('JOKER_RED')];
  state.players[0].table = [{ card: card('H9'), landscape: true, locked: true }];
  state.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  state.turn = 1;
  state.phase = 'battle';
  assert.doesNotThrow(() => app.__setView(view(state, 0)));
  assert.match(String(elements.get('myTable').innerHTML), /locked/);
});

test('says whose turn it is when it is not yours', () => {
  const state = createGame('client-waiting', 3);
  state.turn = 2;
  app.__setView(view(state, 0));
  assert.match(String(elements.get('prompt').innerHTML), /waiting for cleo/i);
});
