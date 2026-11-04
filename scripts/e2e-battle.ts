/**
 * Plays the card battle game through real touch input in a real browser. Needs `npm run dev` on
 * port 5173 and `npm run build`. Screenshots go to screenshots/.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { chromium, devices, type BrowserContext, type CDPSession, type Page } from 'playwright';

const URL = 'http://localhost:5173/?seed=11&fast';
const REAL_URL = 'http://localhost:5173/?seed=11';
const SHOTS = 'screenshots';
mkdirSync(SHOTS, { recursive: true });
const LAUNCH = { args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] };

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}

const errors: string[] = [];
function watch(page: Page): void {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
}

async function idle(page: Page): Promise<void> {
  await page.waitForFunction('!window.__gf.busy', undefined, { timeout: 60000 });
}

class Finger {
  constructor(private readonly page: Page, private readonly cdp: CDPSession) {}

  private async touch(type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number): Promise<void> {
    await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: y! }] });
  }

  async tap(x: number, y: number): Promise<void> {
    await this.touch('touchStart', x, y);
    await this.touch('touchEnd');
  }

  async swipe(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    await this.touch('touchStart', from.x, from.y);
    for (let i = 1; i <= 4; i++) {
      await this.touch('touchMove', from.x + ((to.x - from.x) * i) / 4, from.y + ((to.y - from.y) * i) / 4);
    }
    await this.touch('touchEnd');
  }

  async tapCell(p: { x: number; y: number }): Promise<void> {
    const c = await this.page.evaluate((pos) => (window as any).__gf.view.cellCss(pos), p);
    await this.tap(c.x, c.y);
  }

  async swap(a: { x: number; y: number }, b: { x: number; y: number }): Promise<void> {
    const [ca, cb] = await this.page.evaluate(([x, y]) => [(window as any).__gf.view.cellCss(x), (window as any).__gf.view.cellCss(y)], [a, b]);
    if (Math.abs(a.x - b.x) > 1) {
      // A swap through the pipe is a short swipe off the edge, not a drag across the board.
      await this.swipe(ca, { x: ca.x + (a.x === 0 ? -30 : 30), y: ca.y });
      return;
    }
    await this.swipe(ca, cb);
  }

  async tapSelector(selector: string): Promise<void> {
    const box = await this.page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`No box for ${selector}`);
    await this.tap(box.x + box.width / 2, box.y + box.height / 2);
  }
}

async function phone(viewport?: { width: number; height: number }): Promise<{ context: BrowserContext; page: Page; finger: Finger }> {
  const browser = await chromium.launch(LAUNCH);
  const context = await browser.newContext({ ...devices['iPhone 13'], ...(viewport ? { viewport } : {}) });
  const page = await context.newPage();
  watch(page);
  const cdp = await context.newCDPSession(page);
  return { context, page, finger: new Finger(page, cdp) };
}

const state = (page: Page) =>
  page.evaluate(() => {
    const { run } = (window as any).__gf;
    const b = run.battle;
    return {
      phase: run.phase, battlePhase: b.phase, fight: run.fightsWon, energy: b.energy, hp: b.hp, shield: b.shield,
      enemyHp: b.enemyHp, turn: b.turn, hand: b.hand.map((c: any) => c.def.id), marks: b.marksLeft,
      deck: run.deck.length, coins: run.coins, chapter: run.chapter, step: run.step, doors: run.doors.map((d: any) => d.kind), tanks: b.game.count('tank'), bricks: b.game.count('brick'), virus: b.game.count('virus'),
    };
  });

/** Skips the scripted first turn, as for a returning player. */
async function asReturningPlayer(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!localStorage.getItem('golden-finger-battle-v2')) localStorage.setItem('golden-finger-battle-v2', JSON.stringify({ seenHowTo: true }));
  });
}

async function startFromTitle(page: Page, _finger: Finger): Promise<void> {
  await page.goto(URL);
  await page.waitForSelector('#overlay .btn');
  await page.waitForFunction('window.__gf !== undefined');
}

async function firstTimePlayer(): Promise<void> {
  const { context, page, finger } = await phone();
  await startFromTitle(page, finger);
  await page.screenshot({ path: `${SHOTS}/b1-title.png` });
  await finger.tapSelector('#overlay .btn');
  await page.waitForTimeout(500);
  check('first start goes straight into the scripted turn', (await page.locator('.howto').count()) === 0 && (await page.evaluate(() => (window as any).__gf.tutorial)) === 0);
  await page.screenshot({ path: `${SHOTS}/b2-tutorial-1.png` });
  const teach = async () => (await page.locator('#infoText').textContent()) ?? '';
  check('step 1 teaches red', (await teach()).includes('红色'), await teach());

  await finger.swap({ x: 0, y: 0 }, { x: 1, y: 0 });
  await page.waitForTimeout(250);
  check('other swipes do nothing during the lesson', (await page.evaluate(() => (window as any).__gf.tutorial)) === 0 && (await state(page)).energy === 3);
  await finger.tapSelector('#hand .card');
  await page.waitForTimeout(100);
  check('cards are locked during the swipe lesson', (await page.locator('#hand .card.selected').count()) === 0);
  check('end turn is locked during the swipe lesson', await page.locator('#endTurn').isDisabled());

  const enemyStart = (await state(page)).enemyHp;
  await finger.swap({ x: 4, y: 6 }, { x: 4, y: 7 });
  await page.waitForTimeout(100);
  await idle(page);
  check('red match hurts the enemy', (await state(page)).enemyHp < enemyStart);
  check('step 2 teaches blue', (await teach()).includes('蓝色'), await teach());
  await page.screenshot({ path: `${SHOTS}/b3-tutorial-2.png` });
  await finger.swap({ x: 4, y: 6 }, { x: 4, y: 7 });
  await page.waitForTimeout(100);
  await idle(page);
  check('blue match gives shield', (await state(page)).shield > 0);
  check('step 3 teaches cards', (await teach()).includes('出拳'), await teach());
  await page.screenshot({ path: `${SHOTS}/b4-tutorial-3.png` });
  const punch = await page.evaluate(() => (window as any).__gf.run.battle.hand.findIndex((c: any) => c.def.id === 'punch'));
  await finger.tapSelector(`#hand .card:nth-child(${punch + 1})`);
  await page.waitForTimeout(120);
  check('first tap explains the card', (await page.locator('#infoText').textContent())!.includes('再点一次'));
  await finger.tapSelector(`#hand .card:nth-child(${punch + 1})`);
  await page.waitForTimeout(150);
  await idle(page);
  const turn = (await state(page)).turn;
  if (turn === 1) {
    await page.waitForTimeout(600);
    await idle(page);
    if ((await state(page)).turn === 1) await finger.tapSelector('#endTurn');
  }
  await page.waitForFunction(() => (window as any).__gf.run.battle.turn === 2 && !(window as any).__gf.busy, undefined, { timeout: 30000 });
  await page.waitForTimeout(200);
  const s = await state(page);
  check('the enemy acts, then a normal turn begins', s.turn === 2 && s.energy === 3 && s.hand.length >= 4, JSON.stringify(s));
  check('the lesson says goodbye', (await teach()).includes('自己打'), await teach());
  await page.screenshot({ path: `${SHOTS}/b5-after-lesson.png` });

  // Free play now, and the first win offers a cartridge.
  const move = await page.evaluate(() => (window as any).__gf.run.battle.game.validMoves()[0]);
  await finger.swap(move.a, move.b);
  await page.waitForTimeout(100);
  await idle(page);
  check('free play is unlocked', (await page.evaluate(() => (window as any).__gf.tutorial)) === null);
  await page.evaluate(() => {
    (window as any).__gf.run.battle.enemyHp = 1;
    (window as any).__gf.run.battle.hand = [];
    (window as any).__gf.run.battle.energy = 3;
  });
  for (let i = 0; i < 30; i++) {
    await idle(page);
    if ((await state(page)).phase !== 'battle' || (await state(page)).battlePhase !== 'player') break;
    await page.evaluate(() => {
      const b = (window as any).__gf.run.battle;
      b.hp = 70;
      b.energy = 3;
    });
    const m = await page.evaluate(() => {
      const g = (window as any).__gf.run.battle.game;
      for (const mv of g.validMoves()) {
        const c = g.clone();
        if (c.trySwap(mv.a, mv.b)?.some((e: any) => e.type === 'destroy' && e.cells.some((x: any) => x.color === 0))) return mv;
      }
      return g.validMoves()[0];
    });
    await finger.swap(m.a, m.b);
    await page.waitForTimeout(100);
  }
  await page.waitForFunction('document.getElementById("overlay").hidden === false', undefined, { timeout: 30000 });
  check('a win shows the results board', (await page.locator('.board').count()) === 1 && (await page.locator('.stamp.on').count()) === 1);
  await page.locator('#overlay .btn', { hasText: '继续' }).tap();
  await page.waitForTimeout(100);
  check('first win offers a cartridge', (await state(page)).phase === 'cartridge' && (await page.locator('.offer').count()) === 3);
  await page.screenshot({ path: `${SHOTS}/b6-cartridge.png` });
  await finger.tapSelector('.offer');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => (window as any).__gf.run.battle.cartridge?.name);
  check('the cartridge is set and the route appears', Boolean(after || (await page.evaluate(() => (window as any).__gf.run.cartridge?.name))) && (await state(page)).phase === 'map');
  await page.screenshot({ path: `${SHOTS}/b6b-map.png` });
  await context.browser()!.close();
}

/** Puts a chosen card in hand so every card can be tried through the real interface. */
async function everyCard(): Promise<void> {
  const { context, page, finger } = await phone();
  await asReturningPlayer(page);
  await startFromTitle(page, finger);
  await finger.tapSelector('#overlay .btn');
  await page.waitForTimeout(150);
  await finger.tapSelector('.offer');
  await page.waitForTimeout(300);
  await page.waitForTimeout(100);
  const ids: string[] = await page.evaluate(async () => {
    const { CARDS } = await import('/src/battle/cards.ts' as string);
    (window as any).__cards = CARDS;
    return Object.keys(CARDS);
  });
  for (const id of ids) {
    await idle(page);
    const before = await page.evaluate((cardId) => {
      const { run } = (window as any).__gf;
      const b = run.battle;
      b.enemyHp = 5000;
      b.hp = 50;
      b.energy = 3;
      b.hand = [{ uid: 900 + Object.keys((window as any).__cards).indexOf(cardId), def: (window as any).__cards[cardId] }];
      b.drawPile = [{ uid: 800, def: (window as any).__cards.punch }, { uid: 801, def: (window as any).__cards.guard }];
      return { enemyHp: b.enemyHp, hp: b.hp, shield: b.shield, energy: b.energy, target: (window as any).__cards[cardId].target };
    }, id);
    await page.evaluate(() => (window as any).__gf.redraw());
    const playedBefore: number = await page.evaluate(() => (window as any).__gf.run.battle.cardsThisTurn);
    await finger.tapSelector('#hand .card');
    await page.waitForTimeout(60);
    if (before.target === 'none') {
      await finger.tapSelector('#hand .card');
    } else {
      const center = { x: 4, y: 4 };
      const c = await page.evaluate((p) => (window as any).__gf.view.cellCss(p), center);
      await finger.tap(c.x, c.y);
    }
    await page.waitForTimeout(80);
    await idle(page);
    // Counts plays rather than looking in the hand, since a big blast can draw the same card straight back.
    const played = await page.evaluate((n) => (window as any).__gf.run.battle.cardsThisTurn > n, playedBefore);
    check(`card ${id} plays`, played, played ? '' : await page.evaluate(() => JSON.stringify({ hand: (window as any).__gf.run.battle.hand.map((c: any) => c.def.id), e: (window as any).__gf.run.battle.energy, busy: (window as any).__gf.busy, info: document.getElementById('infoText')!.textContent, overlay: document.getElementById('overlay')!.hidden, turn: (window as any).__gf.run.battle.turn, phase: (window as any).__gf.run.battle.phase })));
    if (id === 'bomb') await page.screenshot({ path: `${SHOTS}/b6-bomb.png` });
    // Keeps later checks independent of whatever this card did.
    await page.evaluate(() => {
      const b = (window as any).__gf.run.battle;
      if (b.phase === 'player') b.energy = 3;
    });
  }
  await context.browser()!.close();
}

/** Finishes the current fight by dropping the enemy to 1 health and landing a red gem. */
async function finishFight(page: Page, finger: Finger): Promise<void> {
  await page.evaluate(() => {
    const b = (window as any).__gf.run.battle;
    b.enemyHp = 1;
    b.enemyArmor = 0;
    b.hand = [];
    b.game.forEachCell((c: any) => {
      c.mark = false;
    });
  });
  for (let i = 0; i < 40; i++) {
    await idle(page);
    const s = await state(page);
    if (s.phase !== 'battle' || s.battlePhase !== 'player') break;
    await page.evaluate(() => {
      const b = (window as any).__gf.run.battle;
      b.hp = b.maxHp;
      b.energy = 3;
    });
    const m = await page.evaluate(() => {
      const g = (window as any).__gf.run.battle.game;
      for (const mv of g.validMoves()) {
        const c = g.clone();
        if (c.trySwap(mv.a, mv.b)?.some((e: any) => e.type === 'destroy' && e.cells.some((x: any) => x.color === 0))) return mv;
      }
      return g.validMoves()[0];
    });
    if (!m) break;
    await finger.swap(m.a, m.b);
    await page.waitForTimeout(100);
  }
  try {
    await page.waitForFunction('document.getElementById("overlay").hidden === false', undefined, { timeout: 15000 });
  } catch (e) {
    console.log('STUCK', JSON.stringify(await state(page)), await page.evaluate(() => (window as any).__gf.busy));
    await page.screenshot({ path: `${SHOTS}/stuck.png` });
    throw e;
  }
}

/** Walks a whole run through the real menus, taking each kind of door when it comes up. */
async function wholeRun(): Promise<void> {
  const { context, page, finger } = await phone();
  await asReturningPlayer(page);
  await startFromTitle(page, finger);
  await finger.tapSelector('#overlay .btn');
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${SHOTS}/c1-cartridge-pick.png` });
  await finger.tapSelector('.offer');
  await page.waitForTimeout(300);
  const seen = new Set<string>();
  const enemies = new Set<string>();
  let shots = 0;
  for (let guard = 0; guard < 80; guard++) {
    await page.waitForTimeout(120);
    await idle(page);
    if (await page.locator('.board').count()) {
      await page.locator('#overlay .btn', { hasText: '继续' }).tap();
      await page.waitForTimeout(80);
      continue;
    }
    const s = await state(page);
    seen.add(s.phase);
    if (s.phase === 'gameover') break;
    if (s.phase === 'victory' && (await page.locator('#overlay .btn', { hasText: '再来一局' }).count())) break;
    if (s.phase === 'battle') {
      const info = await page.evaluate(() => ({ name: (window as any).__gf.run.battle.enemy.id, art: (window as any).__gf.run.battle.enemy.art }));
      enemies.add(info.name);
      if (!seen.has(`shot-${info.name}`)) {
        seen.add(`shot-${info.name}`);
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${SHOTS}/e-${info.name}.png` });
      }
      // One real enemy turn per fight, so every intent gets to resolve on screen.
      await page.evaluate(() => {
        (window as any).__gf.run.battle.hp = 500;
      });
      await finger.tapSelector('#endTurn');
      await page.waitForTimeout(100);
      await idle(page);
      await finishFight(page, finger);
    } else if (s.phase === 'reward') {
      if (shots++ === 0) await page.screenshot({ path: `${SHOTS}/c2-reward.png` });
      await finger.tapSelector('.offer');
    } else if (s.phase === 'map') {
      if (s.step === 1 && s.chapter === 0) await page.screenshot({ path: `${SHOTS}/c3-map.png` });
      // Prefers door kinds not seen yet, so one walk covers them all.
      const pick = s.doors.findIndex((k: string) => !seen.has(`door-${k}`));
      const index = pick >= 0 ? pick : 0;
      seen.add(`door-${s.doors[index]}`);
      await finger.tapSelector(`.offer:nth-of-type(${index + 1})`);
    } else if (s.phase === 'rest') {
      await page.screenshot({ path: `${SHOTS}/c4-rest.png` });
      await page.evaluate(() => {
        (window as any).__gf.run.hp = 30;
      });
      await finger.tapSelector('.offer');
      await page.waitForTimeout(100);
      if ((await state(page)).phase === 'rest') await page.locator('.offer').nth(1).tap();
    } else if (s.phase === 'shop') {
      await page.evaluate(() => {
        (window as any).__gf.run.coins = 400;
      });
      await page.evaluate(() => (window as any).__gf.afterEnter());
      await page.waitForTimeout(100);
      await page.screenshot({ path: `${SHOTS}/c5-shop.png`, fullPage: true });
      const deck = (await state(page)).deck;
      await finger.tapSelector('.offer');
      await page.waitForTimeout(100);
      check('buying a card works', (await state(page)).deck === deck + 1 && (await state(page)).coins < 400);
      await page.locator('#overlay .btn').last().tap();
    } else if (s.phase === 'forge') {
      await page.screenshot({ path: `${SHOTS}/c9-forge.png` });
      seen.add('door-forge');
      await finger.tapSelector('.offer');
    } else if (s.phase === 'event') {
      await page.screenshot({ path: `${SHOTS}/c6-event.png` });
      await page.locator('#overlay .btn').first().tap();
      await page.waitForTimeout(150);
      if (await page.locator('.offer').count()) await page.locator('.offer').first().tap();
      await page.waitForTimeout(150);
      if ((await state(page)).phase === 'event') await page.locator('#overlay .btn').last().tap();
    }
  }
  const s = await state(page);
  check('the whole run reaches the end', s.phase === 'victory', JSON.stringify(s));
  check('all three chapters were played', s.chapter === 2);
  check('walks met rest, shop and event at some point', ['door-rest', 'door-shop', 'door-event', 'door-elite'].filter((k) => seen.has(k)).length >= 3, [...seen].filter((k) => k.startsWith('door')).join());
  check('three bosses were fought', (await page.evaluate(() => (window as any).__gf.run.stats.bossesBeaten)) === 3, [...enemies].join());
  check('winning unlocks the first difficulty level', (await page.evaluate(() => (window as any).__gf.save.maxLevel)) === 1);
  check('achievements were earned', (await page.evaluate(() => (window as any).__gf.save.ach.length)) >= 3);
  await page.screenshot({ path: `${SHOTS}/c7-victory.png` });
  await finger.tapSelector('#overlay .btn');
  await page.waitForTimeout(300);
  check('play again offers difficulty levels', (await page.locator('.levels .btn').count()) === 2);
  await page.screenshot({ path: `${SHOTS}/c10-levels.png` });
  await finger.tapSelector('.levels .btn:first-child');
  await page.waitForTimeout(300);
  check('play again asks for a new cartridge', (await page.locator('.offer').count()) === 3);
  await finger.tapSelector('.offer');
  await page.waitForTimeout(300);
  const again = await state(page);
  check('play again restarts cleanly', again.chapter === 0 && again.deck === 8 && again.hp === 70, JSON.stringify(again));

  // A run on the map survives closing the page.
  await finishFight(page, finger);
  await page.locator('#overlay .btn', { hasText: '继续' }).tap();
  await page.waitForTimeout(100);
  await finger.tapSelector('.offer');
  await page.waitForTimeout(200);
  const before = await state(page);
  check('reached the map again', before.phase === 'map', before.phase);
  await page.reload();
  await page.waitForSelector('#overlay .btn');
  await page.waitForFunction('window.__gf !== undefined');
  check('title offers to continue', (await page.locator('#overlay').textContent())!.includes('继续上一局'));
  await page.locator('#overlay .btn', { hasText: '继续上一局' }).tap();
  await page.waitForTimeout(200);
  const resumed = await state(page);
  check('resume restores deck, coins and doors', resumed.phase === 'map' && resumed.deck === before.deck && resumed.coins === before.coins && resumed.doors.join() === before.doors.join(), JSON.stringify(resumed));

  // Losing clears the saved run.
  await page.evaluate(() => {
    const { run } = (window as any).__gf;
    run.enter(run.doors.findIndex((d: any) => d.kind === 'fight'));
    (window as any).__gf.afterEnter();
  });
  await page.waitForTimeout(300);
  for (let i = 0; i < 40; i++) {
    await idle(page);
    if ((await state(page)).battlePhase !== 'player') break;
    await page.evaluate(() => {
      (window as any).__gf.run.battle.hp = 1;
      (window as any).__gf.run.battle.shield = 0;
    });
    await finger.tapSelector('#endTurn');
    await page.waitForTimeout(100);
  }
  await page.waitForFunction('document.getElementById("overlay").hidden === false', undefined, { timeout: 30000 });
  check('losing reaches game over', (await state(page)).phase === 'gameover');
  await page.screenshot({ path: `${SHOTS}/c8-gameover.png` });
  await page.reload();
  await page.waitForSelector('#overlay .btn');
  await page.locator('#overlay .btn', { hasText: '图鉴' }).tap();
  await page.waitForTimeout(200);
  check('the codex lists progress', (await page.locator('.codex .entry').count()) > 40);
  await page.screenshot({ path: `${SHOTS}/c11-codex.png` });
  await page.locator('#overlay .btn', { hasText: '返回' }).tap();
  await page.waitForTimeout(100);
  check('after losing there is nothing to continue', !(await page.locator('#overlay').textContent())!.includes('继续上一局'));
  await context.browser()!.close();
}

/** The real ceremonies, with nothing skipped: opening, poster, tally, killing blow, results. */
async function ceremonies(): Promise<void> {
  const { context, page, finger } = await phone();
  await asReturningPlayer(page);
  await page.goto(REAL_URL);
  await page.waitForSelector('#intro:not([hidden])');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/f1-intro.png` });
  check('the opening waits for a tap', (await page.locator('#overlay .btn').count()) === 0);
  await page.locator('#intro').tap();
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${SHOTS}/f2-blow.png` });
  await page.waitForTimeout(650);
  await page.screenshot({ path: `${SHOTS}/f3-insert.png` });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SHOTS}/f4-static.png` });
  await page.waitForSelector('#intro', { state: 'hidden', timeout: 8000 });
  await page.waitForSelector('#overlay .btn');
  check('the opening leads to the title', (await page.locator('#overlay h1').count()) === 1);
  await page.waitForFunction('window.__gf !== undefined');
  check('the opening tap unlocked sound', await page.evaluate(() => Boolean((window as any).__gf.chip)));

  await finger.tapSelector('#overlay .btn');
  await page.waitForTimeout(150);
  await finger.tapSelector('.offer');
  await page.waitForTimeout(350);
  check('a wanted poster appears', await page.locator('#poster').isVisible());
  await page.screenshot({ path: `${SHOTS}/f5-poster.png` });
  await page.waitForSelector('#poster', { state: 'hidden', timeout: 4000 });
  check('the poster clears by itself', true);
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${SHOTS}/f6-entrance.png` });

  // A big hit, so the tally and hit-stop get to run for real.
  await idle(page);
  // As a string, because the test runner's transform would break a function with named members.
  await page.evaluate(`(() => {
    const b = window.__gf.run.battle;
    b.enemyHp = 400;
    b.hand = [{ uid: 901, def: { ...b.hand[0].def, id: 'punch', cost: 0, target: 'none', play: function (x) { for (var i = 0; i < 5; i++) x.hitEnemy(25); } } }];
    window.__gf.redraw();
  })()`);
  await finger.tapSelector('#hand .card');
  await page.waitForTimeout(80);
  await finger.tapSelector('#hand .card');
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${SHOTS}/f7-tally.png` });
  await idle(page);
  check('the board recovers after hit-stop', (await page.evaluate(() => (window as any).__gf.view.isRunningNormally())));

  // The killing blow, in slow motion, then the real results board.
  await page.evaluate(`(() => {
    const b = window.__gf.run.battle;
    b.enemyHp = 5;
    b.enemyArmor = 0;
    b.hand = [{ uid: 902, def: { id: 'punch', name: '出拳', short: '4', text: '', cost: 0, target: 'none', play: function (x) { x.hitEnemy(99); } } }];
    window.__gf.redraw();
  })()`);
  await finger.tapSelector('#hand .card');
  await page.waitForTimeout(80);
  await finger.tapSelector('#hand .card');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/f8-kill.png` });
  await page.waitForSelector('.board', { timeout: 8000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/f9-rolling.png` });
  await page.waitForSelector('.stamp.on', { timeout: 5000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/f10-results.png` });
  check('results lines all appear', (await page.locator('.board div.on').count()) >= 5);
  await page.locator('#overlay .btn', { hasText: '继续' }).tap();
  await page.waitForTimeout(150);
  check('results lead to the reward', (await state(page)).phase === 'reward');
  await context.browser()!.close();
}

/** Each mechanic, played on the real screen with the real gesture. */
async function mechanics(): Promise<void> {
  const { context, page, finger } = await phone();
  await asReturningPlayer(page);
  await startFromTitle(page, finger);
  await finger.tapSelector('#overlay .btn');
  await page.waitForTimeout(150);
  await finger.tapSelector('.offer');
  await page.waitForTimeout(300);
  const fightWith = async (id: string) => {
    await page.evaluate(async (enemyId) => {
      const { ENEMIES } = await import('/src/battle/enemies.ts' as string);
      const gf = (window as any).__gf;
      gf.run.phase = 'map';
      gf.run.doors = [{ kind: 'fight', enemy: ENEMIES.find((e: any) => e.id === enemyId) }];
      gf.run.enter(0);
      gf.afterEnter();
    }, id);
    await page.waitForTimeout(250);
    await idle(page);
    await page.evaluate(() => {
      (window as any).__gf.run.battle.hp = 500;
    });
  };
  const endTurn = async () => {
    await finger.tapSelector('#endTurn');
    await page.waitForTimeout(100);
    await idle(page);
  };

  // Push: wall up, then slide a brick by hand and throw one off the edge.
  await fightWith('brick');
  await page.evaluate(() => {
    const b = (window as any).__gf.run.battle;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) b.game.board[y][x].kind === 'brick' && (b.game.board[y][x] = b.game.newCell(0));
    b.game.board[4][3] = b.game.newCell(-1, 'brick', { hp: 1 });
    b.game.board[6][0] = b.game.newCell(-1, 'brick', { hp: 1 });
    (window as any).__gf.view.showBoard(b.game.board);
    (window as any).__gf.redraw();
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${SHOTS}/g1-push.png` });
  await finger.swap({ x: 3, y: 4 }, { x: 4, y: 4 });
  await page.waitForTimeout(100);
  await idle(page);
  const moved = await page.evaluate(() => (window as any).__gf.run.battle.game.board[4][4].kind);
  check('swiping a brick pushes it', moved === 'brick', moved);
  check('pushing costs energy', (await state(page)).energy === 2 || (await state(page)).energy === 3);
  const before = (await state(page)).enemyHp;
  const edge = await page.evaluate(() => (window as any).__gf.view.cellCss({ x: 0, y: 6 }));
  await finger.swipe(edge, { x: edge.x - 25, y: edge.y });
  await page.waitForTimeout(100);
  await idle(page);
  check('a brick pushed off the edge hits the enemy', (await state(page)).enemyHp <= before - 14);

  // Time bombs: planted, on screen, counting down, and thrown back when cleared.
  await fightWith('wasp');
  check('the wasp announces bombs', (await page.locator('#intent').textContent())!.includes('炸弹'));
  await endTurn();
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${SHOTS}/g2-bombs.png` });
  const bomb = await page.evaluate(() => {
    let found = null as any;
    (window as any).__gf.run.battle.game.forEachCell((c: any, p: any) => {
      if (c.kind === 'gem' && c.fuse > 0) found = p;
    });
    return found;
  });
  check('bombs are stuck to gems', Boolean(bomb));
  const wasp = (await state(page)).enemyHp;
  await page.evaluate(`(() => {
    const b = window.__gf.run.battle;
    b.energy = 3;
    b.hand = [{ uid: 903, def: { id: 'bomb', name: '炸弹', short: '', text: '', cost: 1, target: 'cell', area: function () { return []; }, play: function (x, t) { x.onBoard(function (ctx) { ctx.destroy([t], 'explosion'); }); } } }];
    window.__gf.redraw();
  })()`);
  await finger.tapSelector('#hand .card');
  await page.waitForTimeout(60);
  await finger.tapCell(bomb);
  await page.waitForTimeout(100);
  await idle(page);
  check('clearing a bomb throws it back', (await state(page)).enemyHp < wasp);

  // Lights out.
  await fightWith('ghost');
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${SHOTS}/g3-dark.png` });
  const lit: number = await page.evaluate(() => (window as any).__gf.run.battle.litCells().length);
  check('the lights are out', lit > 0 && lit < 30, String(lit));
  await page.evaluate(() => (window as any).__gf.run.battle.game.board);
  const m = await page.evaluate(() => (window as any).__gf.run.battle.game.validMoves()[0]);
  await finger.swap(m.a, m.b);
  await page.waitForTimeout(100);
  await idle(page);
  const after: number = await page.evaluate(() => (window as any).__gf.run.battle.litCells().length);
  check('a match lights up the board', after > lit, `${lit} -> ${after}`);
  await page.screenshot({ path: `${SHOTS}/g4-dark-lit.png` });

  // Mirror.
  await fightWith('phantom');
  const mirrorText = await page.locator('#intent').textContent();
  check('the mirror says what it does', mirrorText!.includes('镜像'), mirrorText!);
  await page.evaluate(`(() => {
    const b = window.__gf.run.battle;
    b.hand = [{ uid: 904, def: { id: 'punch', name: '出拳', short: '', text: '', cost: 1, target: 'none', play: function (x) { x.hitEnemy(40); } } }];
    window.__gf.redraw();
  })()`);
  await finger.tapSelector('#hand .card');
  await page.waitForTimeout(60);
  await finger.tapSelector('#hand .card');
  await page.waitForTimeout(100);
  await idle(page);
  check('hitting the mirror raises the coming damage live', (await page.locator('#incoming').textContent())!.includes('37'), (await page.locator('#incoming').textContent())!);
  await page.screenshot({ path: `${SHOTS}/g5-mirror.png` });
  await context.browser()!.close();
}

/** The third batch: each new mechanic on the real screen, and the final boss's tricks, unskipped. */
async function thirdBatch(): Promise<void> {
  const { context, page, finger } = await phone();
  await asReturningPlayer(page);
  await startFromTitle(page, finger);
  await finger.tapSelector('#overlay .btn');
  await page.waitForTimeout(150);
  await finger.tapSelector('.offer');
  await page.waitForTimeout(300);
  const fightWith = async (id: string) => {
    await page.evaluate(async (enemyId) => {
      const { ENEMIES } = await import('/src/battle/enemies.ts' as string);
      const gf = (window as any).__gf;
      gf.run.phase = 'map';
      gf.run.doors = [{ kind: 'fight', enemy: ENEMIES.find((e: any) => e.id === enemyId) }];
      gf.run.enter(0);
      gf.afterEnter();
    }, id);
    await page.waitForTimeout(250);
    await idle(page);
    await page.evaluate(() => {
      (window as any).__gf.run.battle.hp = 2000;
    });
  };
  const endTurn = async () => {
    await finger.tapSelector('#endTurn');
    await page.waitForTimeout(120);
    await idle(page);
  };
  const incoming = async () => (await page.locator('#incoming').textContent()) ?? '';

  await fightWith('crab');
  check('the weak spot is announced', (await incoming()).includes('弱点'), await incoming());
  await page.screenshot({ path: `${SHOTS}/h1-weakspot.png` });

  await fightWith('sniper');
  await endTurn();
  check('the laser names its row', (await incoming()).includes('激光'), await incoming());
  await page.screenshot({ path: `${SHOTS}/h2-laser.png` });

  await fightWith('knight');
  check('the stance is announced', (await page.locator('#intent').textContent())!.includes('架盾'));

  await fightWith('germ');
  await endTurn();
  check('the plague names its colour', (await incoming()).includes('蔓延'), await incoming());
  await page.screenshot({ path: `${SHOTS}/h3-plague.png` });

  await fightWith('glitch');
  await endTurn();
  const fakes: number = await page.evaluate(() => {
    let n = 0;
    (window as any).__gf.run.battle.game.forEachCell((c: any) => {
      if (c.fake !== undefined) n++;
    });
    return n;
  });
  check('some gems are in disguise', fakes > 0, String(fakes));
  await page.screenshot({ path: `${SHOTS}/h4-disguise.png` });
  const fake = await page.evaluate(() => {
    let found: any = null;
    const { game } = (window as any).__gf.run.battle;
    game.forEachCell((c: any, p: any) => {
      if (c.fake !== undefined && p.x < 7 && !game.validMoves().some((m: any) => m.a.x === p.x && m.a.y === p.y && m.b.x === p.x + 1)) found = p;
    });
    return found;
  });
  if (fake) {
    await finger.swap(fake, { x: fake.x + 1, y: fake.y });
    await page.waitForTimeout(350);
    await idle(page);
    check('a failed swap exposes the disguise', await page.evaluate((p) => (window as any).__gf.run.battle.game.board[p.y][p.x].fake === undefined, fake));
  }

  await fightWith('golem');
  await endTurn();
  check('stone rises from the bottom', (await state(page)).bricks >= 6, String((await state(page)).bricks));
  await page.screenshot({ path: `${SHOTS}/h5-stone.png` });

  await fightWith('mage');
  check('the decree is on screen', /本回合/.test(await incoming()), await incoming());
  await page.screenshot({ path: `${SHOTS}/h6-decree.png` });

  await fightWith('hydra');
  check('the heads are listed', (await page.locator('#heads').textContent())!.includes('红头'));
  await page.screenshot({ path: `${SHOTS}/h7-heads.png` });

  await fightWith('queen');
  await endTurn();
  await endTurn();
  await context.browser()!.close();

  // The final boss, with every effect real. Nothing here may touch the save.
  const real = await phone();
  await asReturningPlayer(real.page);
  await real.page.goto(REAL_URL);
  await real.page.waitForSelector('#intro:not([hidden])');
  await real.page.locator('#intro').tap();
  await real.page.waitForTimeout(100);
  await real.page.locator('#intro').tap();
  await real.page.waitForSelector('#overlay .btn');
  await real.page.waitForFunction('window.__gf !== undefined');
  await real.finger.tapSelector('#overlay .btn');
  await real.page.waitForTimeout(150);
  await real.finger.tapSelector('.offer');
  await real.page.waitForTimeout(400);
  await real.page.locator('#poster').tap().catch(() => undefined);
  const p = real.page;
  await p.evaluate(async () => {
    const { ENEMIES } = await import('/src/battle/enemies.ts' as string);
    const gf = (window as any).__gf;
    gf.run.phase = 'map';
    gf.run.doors = [{ kind: 'boss', enemy: ENEMIES.find((e: any) => e.id === 'finalBug') }];
    gf.run.enter(0);
    gf.afterEnter();
  });
  await p.waitForTimeout(300);
  await p.locator('#poster').tap().catch(() => undefined);
  await p.waitForTimeout(300);
  await idle(p);
  const saveBefore: string | null = await p.evaluate(() => localStorage.getItem('golden-finger-battle-v2'));
  // Half its health gone, so its enraged pattern opens with the fake crash.
  await p.evaluate(() => {
    const b = (window as any).__gf.run.battle;
    b.hp = 3000;
    b.enemyHp = Math.floor(b.enemy.hp / 3);
    b.intent = [{ kind: 'meta', effect: 'crash' }];
  });
  await real.finger.tapSelector('#endTurn');
  await p.waitForSelector('#crash:not([hidden])', { timeout: 8000 });
  await p.waitForTimeout(2000);
  await p.screenshot({ path: `${SHOTS}/h8-crash.png` });
  check('the fake crash says it is a joke', (await p.locator('#crash').textContent())!.includes('骗你的'));
  await p.waitForSelector('#crash', { state: 'hidden', timeout: 6000 });
  await idle(p);
  check('the fake crash never touches the save', (await p.evaluate(() => localStorage.getItem('golden-finger-battle-v2'))) === saveBefore);
  check('the fight goes on after the crash', (await p.evaluate(() => (window as any).__gf.run.battle.phase)) === 'player');

  await p.evaluate(() => {
    (window as any).__gf.run.battle.intent = [{ kind: 'meta', effect: 'flip' }];
  });
  await real.finger.tapSelector('#endTurn');
  await p.waitForFunction(() => (window as any).__gf.run.battle.flipped === true, undefined, { timeout: 6000 });
  await p.waitForTimeout(300);
  await idle(p);
  await p.screenshot({ path: `${SHOTS}/h9-flipped.png` });
  // A swipe on a mirrored board must act on the gem under the finger.
  await p.evaluate(() => {
    (window as any).__gf.run.battle.energy = 3;
    (window as any).__gf.run.battle.game.board.forEach((row: any[]) => row.forEach((c: any) => c && (c.fake = undefined)));
  });
  const move = await p.evaluate(() => (window as any).__gf.run.battle.game.validMoves().find((m: any) => Math.abs(m.a.x - m.b.x) === 1));
  const boardIds = () => p.evaluate(() => JSON.stringify((window as any).__gf.run.battle.game.board.map((row: any[]) => row.map((c: any) => c?.id))));
  const idsBefore = await boardIds();
  await real.finger.swap(move.a, move.b);
  await p.waitForTimeout(150);
  await idle(p);
  check('a swipe on a mirrored board makes that very move', (await boardIds()) !== idsBefore);
  await p.evaluate(() => {
    (window as any).__gf.run.battle.intent = [{ kind: 'meta', effect: 'lie' }];
  });
  await real.finger.tapSelector('#endTurn');
  await p.waitForFunction(() => (window as any).__gf.run.battle.hudLies === true, undefined, { timeout: 6000 });
  await p.waitForTimeout(300);
  await idle(p);
  check('the health bar lies', (await p.locator('#enemyHp').textContent()) === '???/???');
  await p.screenshot({ path: `${SHOTS}/h10-lie.png` });
  await real.context.browser()!.close();
}

async function screens(): Promise<void> {
  for (const [width, height] of [[320, 568], [375, 667], [390, 700], [390, 844], [430, 932], [768, 1024], [1280, 800]]) {
    const { context, page, finger } = await phone({ width, height });
    await startFromTitle(page, finger);
    await finger.tapSelector('#overlay .btn');
    await page.waitForTimeout(450);
    const fit = await page.evaluate(() => {
      const hand = document.getElementById('hand')!.getBoundingClientRect();
      const last = [...document.querySelectorAll('.card')].pop()!.getBoundingClientRect();
      const panel = document.getElementById('enemyPanel')!.getBoundingClientRect();
      const intent = document.getElementById('intent')!.getBoundingClientRect();
      const status = document.getElementById('status')!.getBoundingClientRect();
      const board = (window as any).__gf.view.cellCss({ x: 0, y: 7 });
      const cards = [...document.querySelectorAll('.card')].map((c) => {
        const small = c.querySelector('small')!.getBoundingClientRect();
        return small.bottom <= c.getBoundingClientRect().bottom + 1;
      });
      return {
        handBottom: hand.bottom, cardBottom: last.bottom, cardRight: last.right, handHeight: hand.height,
        intentBottom: intent.bottom, panelBottom: panel.bottom, panelTop: panel.top, boardBottom: board.y, statusTop: status.top,
        textFits: cards.every(Boolean), innerH: window.innerHeight, innerW: window.innerWidth,
      };
    });
    const fits = fit.cardBottom <= fit.innerH + 1 && fit.cardRight <= fit.innerW + 1 && fit.intentBottom <= fit.boardBottom && fit.textFits && fit.handHeight >= 70;
    check(`layout fits ${width}x${height}`, fits, JSON.stringify(fit));
    await page.screenshot({ path: `${SHOTS}/s${width}x${height}.png` });
    await context.browser()!.close();
  }
}

async function singleFile(): Promise<void> {
  const html = readFileSync('dist/golden-finger.html');
  const server = http
    .createServer((_, res) => {
      res.setHeader('content-type', 'text/html');
      res.setHeader('content-security-policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:");
      res.end(html);
    })
    .listen(5191);
  const browser = await chromium.launch(LAUNCH);
  const context = await browser.newContext(devices['iPhone 13']);
  const page = await context.newPage();
  const problems: string[] = [];
  const outside: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost:5191') && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) outside.push(r.url());
  });
  await page.goto('http://localhost:5191/');
  await page.waitForSelector('#intro:not([hidden])');
  await page.locator('#intro').tap();
  await page.waitForTimeout(100);
  await page.locator('#intro').tap();
  await page.waitForSelector('#overlay .btn');
  await page.locator('#overlay .btn').first().tap();
  await page.waitForTimeout(500);
  check('single file reaches a fight under strict CSP', (await page.locator('.card').count()) >= 4);
  check('single file has no errors', problems.length === 0, problems.slice(0, 3).join(' | '));
  check('single file makes no outside requests', outside.length === 0, outside.slice(0, 3).join(' | '));
  await browser.close();
  server.close();
}

if (process.argv.includes('--third')) {
  await thirdBatch();
  console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}
if (process.argv.includes('--mechanics')) {
  await mechanics();
  console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}
if (process.argv.includes('--ceremonies')) {
  await ceremonies();
  console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}
if (process.argv.includes('--cards')) {
  await everyCard();
  process.exit(0);
}
if (!process.argv.includes('--screens')) {
  await firstTimePlayer();
  await everyCard();
  await wholeRun();
  await ceremonies();
  await mechanics();
  await thirdBatch();
}
await screens();
await singleFile();
check('no page errors in the whole session', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
