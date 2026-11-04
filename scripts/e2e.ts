/**
 * Plays the real game through real input in a real browser. Needs `npm run dev` on port 5173 and
 * `npm run build` for the final check. Any page error, or any behaviour that was not seen, fails.
 */
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import { ALL_CARTRIDGES } from '../src/cartridges';
import { CHEATS } from '../src/core/cheats';

const DEV_URL = 'http://localhost:5173/classic.html?seed=7';
const OUT = 'screenshots';
const VIEW_WIDTH = 256;
const VIEW_HEIGHT = 456;
const CELL = 26;
const BOARD_X = 24;
const BOARD_Y = 96;
const PAD_Y = BOARD_Y + CELL * 8 + 12;
const DPAD = { x: VIEW_WIDTH / 2, y: PAD_Y + 86 };
const LAUNCH_ARGS = ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
const SAVE_KEY = 'golden-finger-save-v1';

const REQUIRED_EVENTS = [
  'swap', 'wrappedSwap', 'match', 'wrappedMatch', 'destroy', 'fall', 'score', 'spawnBomb', 'fuse', 'explode', 'ball',
  'beam', 'chomp', 'coin', 'transform', 'shift', 'damage', 'baseHit', 'disable', 'cheat',
];

mkdirSync(OUT, { recursive: true });
const errors: string[] = [];
const check = (ok: unknown, message: string) => {
  if (!ok) throw new Error(`Check failed: ${message}`);
  console.log(`  ok: ${message}`);
};

function watch(page: Page, name: string) {
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${name}: ${m.text()}`);
  });
}

/** Maps design coordinates to the page, using the same centring as the renderer. */
async function mapper(page: Page) {
  const info = await page.evaluate(() => {
    const r = document.querySelector('canvas')!.getBoundingClientRect();
    const dpr = window.devicePixelRatio;
    const scale = Math.max(1, Math.floor(Math.min((innerWidth * dpr) / 256, (innerHeight * dpr) / 456)));
    return { left: r.left, top: r.top, width: r.width, height: r.height, unit: scale / dpr };
  });
  const viewW = info.width / info.unit;
  const viewH = info.height / info.unit;
  const offsetX = Math.floor((viewW - VIEW_WIDTH) / 2);
  const offsetY = Math.floor(((viewH - VIEW_HEIGHT) * 2) / 3);
  return (x: number, y: number) => ({
    x: info.left + (x + offsetX) * info.unit,
    y: info.top + (y + offsetY) * info.unit,
  });
}

type Map = Awaited<ReturnType<typeof mapper>>;
const cellPoint = (map: Map, c: { x: number; y: number }) => map(BOARD_X + c.x * CELL + CELL / 2, BOARD_Y + c.y * CELL + CELL / 2);

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

const idle = (page: Page) => page.waitForFunction(() => !(window as any).__goldenFinger.busy, undefined, { timeout: 60000 });

async function playMove(page: Page, map: Map, prefer?: string) {
  const move = await page.evaluate((prefer) => {
    const g = (window as any).__goldenFinger;
    const moves = g.run.game?.validMoves() ?? [];
    if (moves.length === 0) return null;
    if (prefer === 'wrapped') {
      const wrapped = moves.find((m: any) => Math.abs(m.a.x - m.b.x) > 1);
      if (wrapped) return wrapped;
    }
    if (prefer === 'bomb') {
      for (const m of moves) {
        const events = g.run.game.clone().trySwap(m.a, m.b) ?? [];
        if (events.some((e: any) => e.type === 'spawnBomb')) return m;
      }
    }
    return moves[Math.floor(Math.random() * moves.length)];
  }, prefer);
  if (!move) return;
  const wrapped = Math.abs(move.a.x - move.b.x) > 1;
  const start = wrapped ? (move.a.x === 0 ? move.a : move.b) : move.a;
  const end = wrapped ? { x: start.x === 0 ? -1 : 8, y: start.y } : move.b;
  await drag(page, cellPoint(map, start), cellPoint(map, end));
  await page.waitForTimeout(20);
  await idle(page);
}

async function newPage(browser: Browser, options: { width?: number; height?: number; save?: object } = {}) {
  const context = await browser.newContext({ viewport: { width: options.width ?? 390, height: options.height ?? 844 }, deviceScaleFactor: 2 });
  if (options.save) {
    await context.addInitScript(([key, value]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    }, [SAVE_KEY, JSON.stringify(options.save)]);
  }
  const page = await context.newPage();
  await page.goto(DEV_URL);
  await page.waitForSelector('#overlay .btn');
  return page;
}

async function freshPlayer(browser: Browser) {
  console.log('\nA new player, with no save');
  const page = await newPage(browser);
  watch(page, 'fresh');
  await page.screenshot({ path: `${OUT}/a1-title.png` });
  await page.click('#overlay .btn');
  await page.waitForSelector('.offer');
  check((await page.locator('.offer').count()) === 3, 'three cartridges are offered');
  const names = await page.locator('.offer b').allTextContents();
  check(names.every((n) => /炸弹|弹球|水管/.test(n)), `only the starters are offered: ${names.join(' ')}`);
  await page.screenshot({ path: `${OUT}/a2-offers.png` });
  await page.locator('.offer').first().click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/a3-board.png` });

  const fill = await page.evaluate(() => {
    const r = document.querySelector('canvas')!.getBoundingClientRect();
    return { w: r.width / innerWidth, h: r.height / innerHeight };
  });
  check(fill.w > 0.99 && fill.h > 0.99, `the canvas fills the screen (${fill.w.toFixed(2)} x ${fill.h.toFixed(2)})`);

  const map = await mapper(page);
  const movesBefore = await page.evaluate(() => (window as any).__goldenFinger.run.game.movesLeft);
  const illegal = await page.evaluate(() => {
    const game = (window as any).__goldenFinger.run.game;
    const legal = game.validMoves();
    for (let y = 0; y < 8; y++) for (let x = 0; x < 7; x++) {
      if (!legal.some((m: any) => m.a.x === x && m.a.y === y && m.b.x === x + 1 && m.b.y === y)) return { x, y };
    }
    return null;
  });
  await drag(page, cellPoint(map, illegal!), cellPoint(map, { x: illegal!.x + 1, y: illegal!.y }));
  await idle(page);
  check((await page.evaluate(() => (window as any).__goldenFinger.run.game.movesLeft)) === movesBefore, 'an illegal swipe costs no move');

  await playMove(page, map);
  check((await page.evaluate(() => (window as any).__goldenFinger.run.game.movesLeft)) === movesBefore - 1, 'a legal swipe uses one move');

  // The first code by tapping the arms of the cross, as a controller is used.
  const arm = (d: string) =>
    map(DPAD.x + (d === 'left' ? -28 : d === 'right' ? 28 : 0), DPAD.y + (d === 'up' ? -28 : d === 'down' ? 28 : 0));
  for (const d of CHEATS[0].code) {
    const p = arm(d);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}/a4-cheat.png` });
  await idle(page);
  const afterCheat = await page.evaluate(() => {
    const g = (window as any).__goldenFinger;
    return { charges: g.run.cheatCharges, found: g.save.discovered, toast: document.getElementById('toast')!.textContent };
  });
  check(afterCheat.charges === 0, 'tapping the code spends the charge');
  check(afterCheat.found.includes('clear'), 'the code is recorded as discovered');
  check(/金手指/.test(afterCheat.toast ?? ''), 'a toast announces the discovery');

  // The second code by swiping, with no charge left: found, but it does nothing.
  const center = map(DPAD.x, DPAD.y);
  const reach = 40;
  for (const d of CHEATS[1].code) {
    const to = { x: center.x + (d === 'left' ? -reach : d === 'right' ? reach : 0), y: center.y + (d === 'up' ? -reach : d === 'down' ? reach : 0) };
    await drag(page, center, to);
    await page.waitForTimeout(20);
  }
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), SAVE_KEY);
  check(stored.discovered.includes('rewind'), 'a swiped code is discovered and saved, even without a charge');

  // Sound toggle in the pad corner.
  const sound = map(VIEW_WIDTH - 27, PAD_Y + 13);
  await page.mouse.click(sound.x, sound.y);
  check(await page.evaluate(() => (window as any).__goldenFinger.save.muted), 'the sound button mutes');
  await page.mouse.click(sound.x, sound.y);
  check(!(await page.evaluate(() => (window as any).__goldenFinger.save.muted)), 'and unmutes');

  // Fail the stage, then lose every life.
  for (const expected of ['failed', 'failed', 'gameover']) {
    await page.evaluate(() => {
      const g = (window as any).__goldenFinger.run.game;
      g.movesLeft = 1;
      g.score = 0;
    });
    await playMove(page, map);
    await idle(page);
    const phase = await page.evaluate(() => (window as any).__goldenFinger.run.phase);
    check(expected === 'failed' ? phase === 'play' : phase === 'gameover', `running out of moves leads to ${expected}`);
  }
  await page.waitForSelector('#overlay .btn');
  await page.screenshot({ path: `${OUT}/a5-gameover.png` });
  const end = await page.locator('#overlay').innerText();
  check(/解锁新卡带/.test(end) && /金币/.test(end), 'finishing a first run unlocks the coin cartridge');

  await page.reload();
  await page.waitForSelector('#overlay .btn');
  check(/最高分/.test(await page.locator('#overlay').innerText()), 'progress survives a reload');
  await page.locator('#overlay .btn.alt').click();
  await page.waitForSelector('.codex');
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${OUT}/a6-codex.png` });
  const codex = await page.locator('.codex').innerText();
  check(/金手指/.test(codex) && /倒带/.test(codex) && /解锁条件/.test(codex), 'the codex shows discoveries and locked items');
  await page.context().close();
}

async function fullRun(browser: Browser) {
  console.log('\nA veteran, through all 12 stages and every cartridge');
  const page = await newPage(browser, {
    save: { runs: 9, bestScore: 1, bossesDefeated: 9, bestBossStreak: 2, victories: 1, discovered: CHEATS.map((c) => c.id), hints: {}, muted: true },
  });
  watch(page, 'full');
  await page.evaluate(() => {
    const g = (window as any).__goldenFinger;
    const seen: Record<string, number> = {};
    (window as any).__seen = seen;
    const original = g.renderer.play.bind(g.renderer);
    g.renderer.play = (events: any[]) => {
      for (const e of events) {
        seen[e.type] = (seen[e.type] ?? 0) + 1;
        if (e.type === 'swap' && e.wrapped) seen.wrappedSwap = (seen.wrappedSwap ?? 0) + 1;
        if (e.type === 'match' && e.groups.some((x: any) => x.wrapped)) seen.wrappedMatch = (seen.wrappedMatch ?? 0) + 1;
      }
      return original(events);
    };
    g.renderer.tweens.speed = 4;
  });
  await page.click('#overlay .btn');
  await page.waitForSelector('.offer');
  const map = await mapper(page);

  // In this order, so that each cartridge meets others and the last three replace earlier ones.
  const order = ['pipe', 'bomb', 'spread', 'coin', 'chomp', 'line', 'twin', 'ball', 'lives'];
  let shot = 0;
  let replaced = 0;
  const heldEvents = new Set<string>();

  const totalStages = await page.evaluate(() => (window as any).__goldenFinger.run.stages.length);
  for (let stage = 0; stage < totalStages; stage++) {
    const wanted = order[stage % order.length];
    await page.evaluate((id) => {
      const g = (window as any).__goldenFinger;
      const held = g.run.installed.find((c: any) => c.def.id === id);
      const def = g.run.offers.find((o: any) => o.cartridge?.id === id)?.cartridge ?? held?.def;
      (window as any).__wantDef = id;
      if (def) g.run.offers = [{ kind: held ? 'upgrade' : 'new', cartridge: def, level: held ? held.level + 1 : 1 }];
    }, wanted);
    const hasWanted = await page.evaluate((id) => (window as any).__goldenFinger.run.offers[0]?.cartridge?.id === id, wanted);
    if (!hasWanted) {
      // Not in the random offer: build it from the full list that the test imported.
      await page.evaluate(async (id) => {
        const g = (window as any).__goldenFinger;
        const modulePath: string = '/src/cartridges/index.ts';
        const mod = await import(modulePath);
        g.run.offers = [{ kind: 'new', cartridge: mod.ALL_CARTRIDGES.find((c: any) => c.id === id), level: 1 }];
      }, wanted);
    }
    await page.evaluate((title) => (window as any).__goldenFinger.showOffers(title), `stage ${stage + 1}`);
    await page.locator('.offer').first().click();
    if (await page.locator('.offer.slot').first().isVisible().catch(() => false)) {
      await page.screenshot({ path: `${OUT}/b-replace.png` });
      await page.locator('.offer.slot').first().click();
      replaced++;
    }
    await page.waitForTimeout(60);

    const label = await page.evaluate(() => (window as any).__goldenFinger.run.stage.label);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${OUT}/b-stage-${label}.png` });

    // Stay on this stage for a while, keeping targets and moves out of the way.
    const hasTanks = await page.evaluate(() => (window as any).__goldenFinger.run.stage.rules.some((r: any) => r.id === 'tank'));
    for (let move = 0; move < (hasTanks ? 26 : 12); move++) {
      await page.evaluate(() => {
        const r = (window as any).__goldenFinger.run;
        if (r.game && r.phase === 'play') {
          r.game.movesLeft = Math.max(r.game.movesLeft, 8);
          r.game.score = 0;
        }
      });
      if ((await page.evaluate(() => (window as any).__goldenFinger.run.stageIndex)) !== stage) break;
      await playMove(page, map, hasTanks ? undefined : move % 3 === 0 ? 'wrapped' : move % 3 === 1 ? 'bomb' : undefined);
      if (shot < 8 && move === 6) {
        await page.screenshot({ path: `${OUT}/b-action-${shot++}.png` });
      }
    }

    // Use a cheat on the first boss, proving a known code lights up and works.
    if (label === '1-B' && (await page.evaluate(() => (window as any).__goldenFinger.run.stageIndex)) === stage) {
      await page.evaluate(() => ((window as any).__goldenFinger.run.cheatCharges = 2));
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');
      await idle(page);
      check(await page.evaluate(() => (window as any).__goldenFinger.run.game.turboMoves === 3), 'the turbo code works by keyboard');
    }

    // Now clear it for real, with one more real move.
    if ((await page.evaluate(() => (window as any).__goldenFinger.run.stageIndex)) === stage) {
      await page.evaluate(() => {
        const r = (window as any).__goldenFinger.run;
        r.game.movesLeft = 5;
        r.game.score = r.stage.target;
      });
      await playMove(page, map);
      await idle(page);
    }
    const state = await page.evaluate(() => {
      const g = (window as any).__goldenFinger;
      return { phase: g.run.phase, index: g.run.stageIndex, overlay: document.getElementById('overlay')!.hidden, text: document.getElementById('overlay')!.innerText };
    });
    check(state.index === stage + 1, `stage ${label} clears`);
    for (const id of await page.evaluate(() => (window as any).__goldenFinger.run.installed.map((c: any) => c.def.id))) heldEvents.add(id);
    if (['1-B', '2-B'].includes(label)) {
      check(/Boss 倒下了/.test(state.text), `${label} shows the boss reward`);
      await page.screenshot({ path: `${OUT}/b-reward-${label}.png` });
      await page.locator('#overlay .btn').click();
      await page.waitForSelector('.offer');
    } else if (stage < totalStages - 1) {
      await page.screenshot({ path: `${OUT}/b-offers-${label}.png` });
    }
  }
  check(replaced >= 3, `full slots ask what to replace (${replaced} times)`);
  check(heldEvents.size === ALL_CARTRIDGES.length, `every cartridge was played (${heldEvents.size})`);

  await page.waitForSelector('#overlay .btn');
  await page.screenshot({ path: `${OUT}/b-victory.png` });
  check(/通关/.test(await page.locator('#overlay').innerText()), 'the last boss leads to the victory screen');

  const seen = await page.evaluate(() => (window as any).__seen);
  console.log('  events:', JSON.stringify(seen));
  const missing = REQUIRED_EVENTS.filter((k) => !seen[k]);
  if (missing.length) errors.push(`never played: ${missing.join(', ')}`);
  await page.locator('#overlay .btn').first().click();
  await page.waitForSelector('.offer');
  check((await page.locator('.offer').count()) === 3, 'playing again starts a new run');
  await page.context().close();
}

async function musicCheck(browser: Browser) {
  console.log('\nMusic, rendered offline and measured (no human has listened to it)');
  const page = await newPage(browser);
  watch(page, 'music');
  const results = await page.evaluate(async () => {
    const modulePath: string = '/src/audio/music.ts';
    const m = await import(modulePath);
    const out: Record<string, { peak: number; rms: number; silentStart: number; seconds: number }> = {};
    for (const id of Object.keys(m.TRACKS)) {
      const track = m.TRACKS[id];
      const seconds = m.trackLength(track) * m.stepSeconds(track);
      const ctx = new OfflineAudioContext(1, Math.ceil(44100 * seconds), 44100);
      const noise = m.makeNoiseBuffer(ctx);
      const bus = ctx.createGain();
      bus.gain.value = 0.45 * 0.5;
      bus.connect(ctx.destination);
      for (let i = 0; i < m.trackLength(track); i++) m.scheduleStep(ctx, bus, noise, track, i, i * m.stepSeconds(track));
      const data = (await ctx.startRendering()).getChannelData(0);
      let peak = 0;
      let sum = 0;
      for (const v of data) {
        peak = Math.max(peak, Math.abs(v));
        sum += v * v;
      }
      out[id] = { peak, rms: Math.sqrt(sum / data.length), silentStart: 0, seconds };
    }
    return out;
  });
  for (const [id, r] of Object.entries(results)) {
    console.log(`  ${id}: ${r.seconds.toFixed(1)}s loop, peak ${r.peak.toFixed(3)}, rms ${r.rms.toFixed(3)}`);
    check(r.peak < 1 && r.peak > 0.02 && r.rms > 0.005, `${id} is audible and does not clip`);
  }
  const lengths = await page.evaluate(async () => {
    const modulePath: string = '/src/audio/music.ts';
    const m = await import(modulePath);
    return Object.values(m.TRACKS).map((t: any) => [t.lead.length, t.bass.length, t.drums.length]);
  });
  check(lengths.every((l: number[]) => l[0] === l[1] && l[1] === l[2]), 'every voice in a track has the same length');

  // The live scheduler too: the track must switch and stop on request.
  const live = await page.evaluate(async () => {
    const { chip } = (window as any).__goldenFinger;
    chip.unlock();
    chip.playMusic('boss');
    await new Promise((r) => setTimeout(r, 300));
    const during = chip.currentTrack;
    chip.playMusic(null);
    return { during, after: chip.currentTrack };
  });
  check(live.during === 'boss' && live.after === null, 'the music player starts and stops');
  await page.context().close();
}

async function screenSizes(browser: Browser) {
  console.log('\nOther screen sizes');
  for (const [name, width, height] of [['small', 320, 568], ['android', 360, 800], ['tablet', 768, 1024], ['desktop', 1280, 720]] as const) {
    const page = await newPage(browser, { width, height });
    watch(page, name);
    await page.click('#overlay .btn');
    await page.waitForSelector('.offer');
    const fits = await page.evaluate(() => {
      const list = document.querySelector('.offers')!.getBoundingClientRect();
      return list.left >= 0 && list.right <= innerWidth;
    });
    check(fits, `${name}: the menu fits`);
    await page.locator('.offer').first().click();
    await page.waitForTimeout(700);
    const map = await mapper(page);
    const top = map(0, 0);
    const bottom = map(VIEW_WIDTH, VIEW_HEIGHT);
    check(top.x >= -1 && top.y >= -1 && bottom.x <= width + 1 && bottom.y <= height + 1, `${name}: the whole game is on screen`);
    await playMove(page, map);
    await page.screenshot({ path: `${OUT}/c-${name}.png` });
    await page.context().close();
  }
}

/** The shipped file, under a policy that forbids eval and any outside request. */
async function singleFile(browser: Browser) {
  console.log('\nThe single-file build, under a strict content security policy');
  const html = readFileSync('dist/golden-finger.html');
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:; media-src data: blob:; connect-src 'none'";
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;

  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  const local: string[] = [];
  page.on('pageerror', (e) => local.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') local.push(m.text());
  });
  page.on('request', (r) => {
    if (!r.url().startsWith(`http://localhost:${port}`) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) local.push(`outside request: ${r.url()}`);
  });
  await page.goto(`http://localhost:${port}/`);
  await page.waitForSelector('#overlay .btn', { timeout: 15000 });
  await page.click('#overlay .btn');
  await page.locator('.offer').first().click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/d-single-file.png` });
  const map = await mapper(page);
  // No test hook exists in the shipped build, so sweep swipes across the board; many will be legal.
  for (let i = 0; i < 40; i++) {
    const c = { x: i % 7, y: 2 + Math.floor(i / 7) };
    await drag(page, cellPoint(map, c), cellPoint(map, { x: c.x + 1, y: c.y }));
    await page.waitForTimeout(170);
  }
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/d-single-file-played.png` });
  server.close();
  await page.context().close();
  check(local.length === 0, `no errors or outside requests under the policy${local.length ? `: ${local.slice(0, 5).join(' | ')}` : ''}`);
  check(html.length < 16 * 1024 * 1024, `${(html.length / 1024).toFixed(0)} KB, one file`);
}

async function main() {
  const browser = await chromium.launch({ args: LAUNCH_ARGS });
  await freshPlayer(browser);
  await fullRun(browser);
  await musicCheck(browser);
  await screenSizes(browser);
  await singleFile(browser);
  await browser.close();
  if (errors.length) {
    console.error('\nPage errors or gaps:\n' + [...new Set(errors)].slice(0, 15).join('\n'));
    process.exit(1);
  }
  console.log('\nAll checks passed, no page errors.');
}

main().catch((e) => {
  console.error(e);
  if (errors.length) console.error([...new Set(errors)].slice(0, 15).join('\n'));
  process.exit(1);
});
