import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';

/* A real DOM: this test actually clicks the UI and inspects what it sends. */

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const { document, window } = parseHTML(html);

const events: { ev: string; payload: any }[] = [];
const socketStub: any = {
  handlers: {} as Record<string, ((...a: any[]) => void)[]>,
  on(ev: string, fn: (...a: any[]) => void) {
    (this.handlers[ev] ||= []).push(fn);
  },
  emit(ev: string, payload: any, ack?: (r: any) => void) {
    events.push({ ev, payload });
    ack?.({ ok: true, code: 'ABCDE', seat: 0, state: null });
  },
};

const g = globalThis as any;
g.document = document;
g.window = window;
g.io = () => socketStub;
g.fetch = async () => ({ json: async () => ({ build: 'test' }) });
g.sessionStorage = { getItem: () => null, setItem: () => {} };
g.setInterval = () => 0;
g.clearInterval = () => {};
g.location = { reload: () => {} };

const app = await import('../public/app.js');
const { createGame } = await import('../src/state.ts');
const { viewFor } = await import('../src/server/views.ts');
const { buildDeck } = await import('../src/cards.ts');
const { reduce } = await import('../src/reduce.ts');

const deck = buildDeck();
const card = (id: string) => deck.find((c) => c.id === id)!;
const tick = () => new Promise((r) => setImmediate(r));

function click(selector: string): void {
  const el = document.querySelector(selector) as any;
  assert.ok(el, `missing element ${selector}`);
  assert.ok(typeof el.onclick === 'function', `no click handler on ${selector}`);
  el.onclick({ stopPropagation() {} });
}
const lastAction = () => events.filter((e) => e.ev === 'action').at(-1)?.payload.action;

function reset(): void {
  events.length = 0;
}

test('selecting a card then Place sends PLACE', async () => {
  reset();
  const state = createGame('dom-1', 2);
  state.players[0].hand = [card('S2'), card('H3')];
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));

  click('#myHand [data-card="S2"]');
  assert.equal(document.querySelector('#myHand [data-card="S2"]')?.classList.contains('selected'), true);
  click('#place');
  await tick();
  assert.equal(lastAction()?.t, 'PLACE');
  assert.equal(lastAction()?.cardId, 'S2');
});

test('Discard & draw is the only action when the hand is full and nothing is selected', async () => {
  reset();
  const state = createGame('dom-2', 2);
  state.players[0].hand = [card('S2'), card('H3')];
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));
  assert.equal((document.querySelector('#draw') as any).hasAttribute('disabled'), true);
  assert.equal((document.querySelector('#place') as any).hasAttribute('disabled'), true);
  click('#myHand [data-card="H3"]');
  click('#discardDraw');
  await tick();
  assert.deepEqual(lastAction(), { t: 'DISCARD_DRAW', cardId: 'H3' });
});

test('challenge names the picked target', async () => {
  reset();
  const state = createGame('dom-3', 3);
  state.players[0].hand = [card('S2'), card('H3')];
  state.players[0].table = [{ card: card('D4'), landscape: false }];
  state.players[1].table = [{ card: card('C5'), landscape: false }];
  state.players[2].table = [{ card: card('H6'), landscape: false }];
  app.__setView(viewFor(state, 0, ['Ana', 'Ben', 'Cleo']));

  click('#myHand [data-card="S2"]');
  const button = document.querySelector('#chPlayer') as any;
  assert.match(button.textContent, /Challenge/);
  click('#chPlayer');
  await tick();
  assert.equal(lastAction()?.t, 'CHALLENGE_PLAYER');
  assert.equal(lastAction()?.cardId, 'S2');
  assert.ok([1, 2].includes(lastAction()?.target));
});

test('heal: click the damaged card, then one of the cards under the button', async () => {
  reset();
  const state = createGame('dom-4', 2);
  state.players[0].hand = [card('H5'), card('S2')];
  state.players[0].table = [{ card: card('H9'), landscape: true }];
  state.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  state.turn = 1;
  state.phase = 'battle';
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));

  click('#myTable .cardHeal');
  const option = document.querySelector('#myTable .healOpt') as any;
  assert.ok(option, 'the matching card appears under the button');
  option.onclick({ stopPropagation() {} });
  await tick();
  assert.equal(lastAction()?.t, 'HEAL');
  assert.equal(lastAction()?.cardId, 'H5');
  assert.equal(lastAction()?.targetId, 'H9');
});

test('taking a card with a full hand asks for a replacement', async () => {
  reset();
  const state = createGame('dom-5', 2);
  state.players[0].hand = [card('S2'), card('H3')];
  state.players[0].table = [
    { card: card('D4'), landscape: false },
    { card: card('C5'), landscape: false },
    { card: card('S7'), landscape: false },
    { card: card('H8'), landscape: false },
  ];
  state.players[1].table = [{ card: card('C9'), landscape: true }];
  state.pending = [{ type: 'take', winner: 0, loser: 1 }];
  state.pendingSeat = 0;
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));

  // first click on the card to take
  const target = document.querySelector('#seats [data-card="C9"]') as any;
  assert.ok(target, 'the loser card is clickable');
  target.onclick({ stopPropagation() {} });
  await tick();
  assert.equal(lastAction(), undefined, 'nothing sent yet — a replacement is required');

  // then pick which of your own cards to replace
  click('#myTable [data-card="D4"]');
  await tick();
  assert.equal(lastAction()?.t, 'TAKE');
  assert.equal(lastAction()?.cardId, 'C9');
  assert.equal(lastAction()?.replaceId, 'D4');
});

test('Replace card: pick a hand card, then the table card it replaces', async () => {
  reset();
  const state = createGame('dom-6', 2);
  state.players[0].hand = [card('S2'), card('H3')];
  state.players[0].table = [
    { card: card('D4'), landscape: false },
    { card: card('C5'), landscape: false },
    { card: card('S7'), landscape: false },
    { card: card('H8'), landscape: false },
  ];
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));

  click('#myHand [data-card="S2"]');
  assert.match((document.querySelector('#place') as any).textContent, /Replace/);
  click('#place');
  await tick();
  assert.equal(lastAction(), undefined, 'nothing sent until a slot is chosen');
  click('#myTable [data-card="D4"]');
  await tick();
  assert.equal(lastAction()?.t, 'PLACE');
  assert.equal(lastAction()?.cardId, 'S2');
  assert.equal(lastAction()?.replaceId, 'D4');
});

test('joker: press the button, then click a matching-colour card', async () => {
  reset();
  const state = createGame('dom-7', 2);
  state.players[0].hand = [card('JOKER_RED'), card('S2')];
  state.players[0].table = [{ card: card('D4'), landscape: false }];
  state.players[1].table = [
    { card: card('H9'), landscape: false },
    { card: card('C5'), landscape: false },
  ];
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));

  const jokerButton = document.querySelector('#actions [data-joker]') as any;
  assert.ok(jokerButton, 'the joker button is offered');
  jokerButton.onclick();
  await tick();
  assert.equal(lastAction(), undefined, 'arming the joker sends nothing');

  const target = document.querySelector('#seats [data-card="H9"]') as any;
  assert.ok(target, 'the red card is clickable');
  target.onclick({ stopPropagation() {} });
  await tick();
  assert.equal(lastAction()?.t, 'JOKER_STRIKE');
  assert.equal(lastAction()?.jokerId, 'JOKER_RED');
  assert.equal(lastAction()?.targetSeat, 1);
  assert.equal(lastAction()?.targetId, 'H9');
});

test('revive and brace prompts send their actions', async () => {
  reset();
  const state = createGame('dom-8', 2);
  state.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  state.pending = [{ type: 'revive', seat: 0 }];
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));
  click('#reviveYes');
  await tick();
  assert.deepEqual(lastAction(), { t: 'REVIVE', yes: true });

  reset();
  const brace = createGame('dom-9', 2);
  brace.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  brace.players[1].hand = [card('D4')];
  brace.pending = [{ type: 'brace', seat: 1 }];
  app.__setView(viewFor(brace, 1, ['Ana', 'Ben']));
  click('#braceDone');
  await tick();
  assert.deepEqual(lastAction(), { t: 'DONE_BRACING' });
});

test('drag and drop heals', async () => {
  reset();
  const state = createGame('dom-10', 2);
  state.players[0].hand = [card('H5'), card('S2')];
  state.players[0].table = [{ card: card('H9'), landscape: true }];
  state.battle = { kind: 'player', participants: [0, 1], initiator: 0, status: 'halted' };
  state.turn = 1;
  state.phase = 'battle';
  app.__setView(viewFor(state, 0, ['Ana', 'Ben']));

  const target = document.querySelector('#myTable [data-card="H9"]') as any;
  target.ondrop({ preventDefault() {}, dataTransfer: { getData: () => 'H5' } });
  await tick();
  assert.equal(lastAction()?.t, 'HEAL');
  assert.equal(lastAction()?.cardId, 'H5');
});
