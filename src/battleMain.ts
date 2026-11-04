import 'pixi.js/unsafe-eval';
import { Application } from 'pixi.js';
import { Chip } from './audio/chip';
import type { TrackId } from './audio/music';
import { BONUS_ENERGY_CAP, DECREE_TEXT, ENERGY_PER_TURN, GEM_ATTACK, GEM_DRAW, GEM_ENERGY, GEM_HEAL, GEM_SHIELD, type CardInstance } from './battle/battle';
import type { CardDef } from './battle/cards';
import type { BattleCartridge } from './battle/cartridges';
import { BattleRun, type FightReport, type RunSave } from './battle/run';
import { playIntro } from './battle/intro';
import { drawEnemy } from './battle/enemyArt';
import { CARDS } from './battle/cards';
import { CARTRIDGES } from './battle/cartridges';
import { CHAPTERS, ENEMIES } from './battle/enemies';
import { GEM_MODS } from './battle/gems';
import { MUTATORS } from './battle/mutators';
import { ACHIEVEMENTS, LEVELS, locksFor, MAX_LEVEL, unlockHint } from './battle/progress';
import { RELIC_POOL } from './battle/relics';
import { cardIcon, deckPicker, doorOption, element, enemyIcon, gemIcon, option, shopTexts, statusLine } from './battle/screens';
import { BattleView, type HudPatch } from './battle/view';
import { PRICE_HEAL, PRICE_REMOVE, REST_HEAL_RATIO } from './battle/run';
import { findMatches } from './core/board';
import { HEIGHT, WIDTH, type Pos } from './core/types';
import type { Direction } from './input/cheat';

const SAVE_KEY = 'golden-finger-battle-v2';
const FIGHT_TIP_MS = 3500;
const POSTER_MS = 1500;
const BOSS_POSTER_MS = 2100;
const SCORE_LINE_MS = 240;

interface BattleSave {
  runs: number;
  wins: number;
  bestFight: number;
  muted: boolean;
  seenHowTo: boolean;
  tips: string[];
  /** The run in progress, saved each time the route map shows. */
  run: RunSave | null;
  ach: string[];
  /** Cartridges that have won a run. */
  wonWith: string[];
  /** The highest difficulty cleared with each cartridge. */
  best: Record<string, number>;
  /** The highest difficulty level open to play. */
  maxLevel: number;
  seenEnemies: string[];
}

function loadSave(): BattleSave {
  const empty: BattleSave = { runs: 0, wins: 0, bestFight: 0, muted: false, seenHowTo: false, tips: [], run: null, ach: [], wonWith: [], best: {}, maxLevel: 0, seenEnemies: [] };
  try {
    return { ...empty, ...JSON.parse(window.localStorage.getItem(SAVE_KEY) ?? '{}') };
  } catch {
    return empty;
  }
}

function writeSave(save: BattleSave): void {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // Without storage the game still plays; it just forgets between visits.
  }
}

/** Lets automated tests skip the ceremonies, in development builds only. */
const FAST = import.meta.env.DEV && new URLSearchParams(location.search).has('fast');

function newSeed(): number {
  const fromUrl = new URLSearchParams(location.search).get('seed');
  return fromUrl ? Number(fromUrl) : Math.floor(Math.random() * 2 ** 31);
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const GEM_LABELS: [number, string, string][] = [
  [GEM_ATTACK, '攻击', '红：打敌人。'],
  [GEM_SHIELD, '护盾', '蓝：挡下一次伤害，下回合清零。'],
  [GEM_HEAL, '回血', '绿：回一点血。'],
  [GEM_ENERGY, '能量', `黄：退回 1 点能量（每回合最多 ${BONUS_ENERGY_CAP} 次）。`],
  [GEM_DRAW, '抽牌', '紫：多抽 1 张牌。'],
];

/** The scripted first turn: one idea per step, and only the taught action works. */
const TUTORIAL_SWAP = { a: { x: 4, y: 6 }, b: { x: 4, y: 7 } };
const TUTORIAL_TEXT = [
  '第一步：按住<b>发光的宝石</b>往下滑，连成 3 颗<b>红色</b>，就能打敌人。',
  '敌人这回合要打你。再滑一次，连成 3 颗<b>蓝色</b>，获得<b>护盾</b>挡伤害。',
  '每个动作花 1 点<b>能量</b>（右边的黄方块）。点两下<b>出拳</b>，把最后 1 点用掉。',
  '能量没用完也可以点<b>结束回合</b>。然后轮到敌人。',
];
const TUTORIAL_DONE = '护盾替你挡掉了一部分。接下来自己打吧：看清敌人要做什么，再决定先攻还是先防。';

function trackFor(chapter: number, boss: boolean): TrackId {
  if (boss) return 'boss';
  return (['world1', 'world2', 'world3'] as const)[Math.min(chapter, 2)];
}

async function main(): Promise<void> {
  const app = new Application();
  await app.init({ width: 216, height: 390, background: 0x0c0c14, preference: 'webgl', antialias: false, roundPixels: true, resolution: 1 });
  byId('app').appendChild(app.canvas);

  const save = loadSave();
  const chip = new Chip();
  chip.setMuted(save.muted);
  const overlay = byId<HTMLDivElement>('overlay');
  const panels = ['enemyPanel', 'status', 'handZone', 'soundBtn'].map((id) => byId(id));
  const endTurnButton = byId<HTMLButtonElement>('endTurn');

  let run = new BattleRun(newSeed());
  let busy = false;
  let selected: CardInstance | null = null;
  let tipTimer = 0;
  let tutorial: number | null = null;
  let pendingAch: string[] = [];
  const hud = { enemyHp: 0, enemyArmor: 0, hp: 0, shield: 0, energy: 0 };

  const view = new BattleView(app, chip, {
    onAnyTouch: () => chip.unlock(),
    onSwipe: (from, direction) => void handleSwipe(from, direction),
    isAiming: () => Boolean(selected && selected.def.target !== 'none') && !busy,
    onAim: (pos) => view.highlight(pos && selected ? aimArea(selected.def, pos) : []),
    onAimRelease: (pos) => void releaseAim(pos),
    onHud: patchHud,
    onMeta: (effect) => playMeta(effect),
    onHeads: () => renderHeads(),
    onHandChanged: renderHand,
    onEnemyAct: (label) => renderIntent(label),
  });

  function aimArea(def: CardDef, pos: Pos): Pos[] {
    const cells = def.area?.(run.battle.game, pos) ?? [pos];
    return cells.filter((c) => c.x >= 0 && c.x < WIDTH && c.y >= 0 && c.y < HEIGHT);
  }

  function patchHud(patch: HudPatch): void {
    Object.assign(hud, patch);
    renderHud();
  }

  function renderHeads(): void {
    const box = byId('heads');
    box.replaceChildren(...run.battle.headsAlive().map((head) => {
      const tag = element('span', '', `${head.name} ${head.hp}`);
      tag.style.color = ['#fc7460', '#3cbcfc', '#58d854', '#fcc838', '#d868f8'][head.color];
      return tag;
    }));
  }

  /** The final boss's tricks. None of them ever touches the real save. */
  async function playMeta(effect: 'crash' | 'flip' | 'lie'): Promise<void> {
    if (FAST) {
      view.setFlipped(run.battle.flipped);
      return;
    }
    if (effect === 'flip') {
      await view.glitch(400);
      view.setFlipped(run.battle.flipped);
      showFightTip(run.battle.flipped ? '画面被镜像了！照你看到的方向滑就行。' : '画面翻回来了。');
    } else if (effect === 'lie') {
      await view.glitch(300);
      showFightTip(run.battle.hudLies ? '它的血条开始撒谎了。' : '血条恢复正常了。');
    } else {
      await playFakeCrash();
    }
  }

  function playFakeCrash(): Promise<void> {
    return new Promise((resolve) => {
      chip.playMusicOff();
      chip.tvStatic(0.3);
      const box = byId('crash');
      const lines = ['金手指 遇到了一个致命错误，即将关闭。', '错误代码：0xBADC0DE', '正在删除存档……'];
      box.replaceChildren(element('h3', '', ' 系统错误 '), ...lines.map((line) => element('p', '', line)));
      box.hidden = false;
      window.setTimeout(() => box.append(element('p', '', '……骗你的。')), 1700);
      window.setTimeout(() => box.append(element('p', '', '我还没死呢。接着打。')), 2500);
      window.setTimeout(() => {
        box.hidden = true;
        chip.bossAppear();
        chip.playMusic('boss');
        void view.glitch(500).then(resolve);
      }, 3500);
    });
  }

  function renderHud(): void {
    const { battle } = run;
    if (battle.hudLies) {
      // The bar swings at random and the numbers mean nothing, though the real fight goes on.
      byId('enemyBar').style.width = `${20 + Math.floor(Math.random() * 80)}%`;
      byId('enemyHp').textContent = '???/???';
    } else {
      byId('enemyBar').style.width = `${(100 * hud.enemyHp) / battle.enemy.hp}%`;
      byId('enemyHp').textContent = `${hud.enemyHp}/${battle.enemy.hp}`;
    }
    byId('enemyArmor').textContent = hud.enemyArmor > 0 ? `护甲 ${hud.enemyArmor}` : '';
    byId('hpBar').style.width = `${(100 * hud.hp) / battle.maxHp}%`;
    byId('hpText').textContent = `${hud.hp}/${battle.maxHp}`;
    const shield = byId('shield');
    shield.textContent = `护盾 ${hud.shield}`;
    shield.className = hud.shield > 0 ? '' : 'none';
    const energy = byId('energy');
    const pips = Math.max(ENERGY_PER_TURN + (battle.cartridge?.extraEnergy ?? 0), hud.energy);
    energy.replaceChildren(...Array.from({ length: pips }, (_, i) => element('i', i < hud.energy ? '' : 'spent')));
    renderIncoming();
  }

  /** Live answer to the question the player is solving: how much will this turn cost me? */
  function renderIncoming(): void {
    const { battle } = run;
    const box = byId('incoming');
    box.replaceChildren();
    if (battle.phase !== 'player') return;
    const colorName = (c: number) => ['红', '蓝', '绿', '黄', '紫'][c];
    if (battle.decree) box.append(`${DECREE_TEXT[battle.decree]}${battle.decree === 'noColor' ? `：${colorName(battle.decreeColor)}色` : ''} · `);
    if (battle.laser) box.append(`激光第 ${battle.laser.y + 1} 行打${colorName(battle.laser.color)}色 · `);
    if (battle.plagueColor !== null && battle.game.count('virus') > 0) box.append(`病毒沿${colorName(battle.plagueColor)}色蔓延 · `);
    if (battle.weakSpot) box.append('黄框是弱点 · ');
    const total = battle.incomingDamage();
    if (total === 0 && battle.luckyColor !== null) box.append(`${['红', '蓝', '绿', '黄', '紫'][battle.luckyColor]}宝石本回合翻倍`);
    if (total > 0) {
      const after = Math.max(0, total - hud.shield);
      if (battle.luckyColor !== null) box.append(`${['红', '蓝', '绿', '黄', '紫'][battle.luckyColor]}宝石本回合翻倍 · `);
    box.append(after === 0 ? '这回合挡得住 ' : '不防的话会掉 ', element('b', after === 0 ? 'safe' : '', after === 0 ? '0 血' : `${after} 血`), hud.shield > 0 ? `（${total} - 护盾 ${Math.min(hud.shield, total)}）` : '');
    }
    const tank = battle.turnsUntilTank();
    if (tank !== null && tank > 1) box.append(`${total > 0 ? ' · ' : ''}坦克 ${tank} 回合后到底`);
  }

  function renderIntent(acting = ''): void {
    const intent = byId('intent');
    intent.textContent = acting ? `${acting}！` : run.battle.frozen ? '它被暂停了，这回合不行动' : `它要：${run.battle.intentText}`;
    intent.className = acting ? 'acting' : '';
    if (acting) byId('incoming').replaceChildren();
    else renderIncoming();
  }

  function renderInfo(): void {
    const box = byId('infoText');
    box.replaceChildren();
    box.classList.toggle('teach', tutorial !== null);
    if (tutorial !== null && !selected) {
      box.innerHTML = tutorial < TUTORIAL_TEXT.length ? TUTORIAL_TEXT[tutorial] : TUTORIAL_DONE;
      return;
    }
    if (selected) {
      const { def } = selected;
      const canAfford = selected && run.battle.canPlay(selected);
      const prompt = !canAfford ? '能量不够。' : def.target === 'none' ? '再点一次打出。' : '在棋盘上点选位置，再点这张牌取消。';
      box.append(element('b', '', `${def.name}（${run.battle.costOf(selected)} 能量）`), ` ${def.text} `, prompt);
      return;
    }
    const legend = element('div', 'legend');
    for (const [color, label] of GEM_LABELS) {
      const item = element('span');
      item.append(gemIcon(color), label);
      legend.appendChild(item);
    }
    box.appendChild(legend);
  }

  function renderHand(): void {
    const { battle } = run;
    if (selected && !battle.hand.includes(selected)) selected = null;
    const hand = byId('hand');
    hand.replaceChildren();
    for (const card of battle.hand) {
      const classes = ['card'];
      if (card === selected) classes.push('selected');
      const cost = battle.costOf(card);
      if (cost > hud.energy) classes.push('poor');
      if (card.cursed) classes.push('cursed');
      const button = element('button', classes.join(' '));
      button.dataset.card = card.def.id;
      button.append(element('span', 'cost', String(cost)), cardIcon(card.def.id), element('b', '', card.def.name), element('small', '', card.def.short));
      button.addEventListener('click', () => void tapCard(card));
      hand.appendChild(button);
    }
    byId('deckBtn').textContent = `牌 ${battle.drawPile.length}/${battle.discard.length}`;
    endTurnButton.disabled = busy || battle.phase !== 'player' || (tutorial !== null && tutorial < 2);
    renderInfo();
  }

  function clearSelection(): void {
    selected = null;
    view.highlight([]);
    renderHand();
  }

  async function tapCard(card: CardInstance): Promise<void> {
    if (busy) return;
    chip.unlock();
    if (tutorial !== null && (tutorial < 2 || (tutorial === 2 && card.def.id !== 'punch'))) {
      chip.denied();
      return;
    }
    if (selected !== card) {
      selected = card;
      view.highlight([]);
      chip.swap();
      renderHand();
      return;
    }
    if (card.def.target !== 'none' || !run.battle.canPlay(card)) {
      clearSelection();
      return;
    }
    await perform(() => run.battle.playCard(card.uid, null));
  }

  async function releaseAim(pos: Pos | null): Promise<void> {
    const card = selected;
    view.highlight([]);
    if (!card || !pos || busy) return;
    if (!run.battle.canPlay(card)) {
      chip.denied();
      return;
    }
    await perform(() => run.battle.playCard(card.uid, pos));
  }

  async function handleSwipe(from: Pos, direction: Direction): Promise<void> {
    if (busy || overlay.hidden === false || run.battle.phase !== 'player') return;
    const delta = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[direction];
    if (tutorial === null && run.battle.canPush(from, delta[0], delta[1])) {
      busy = true;
      if (selected) clearSelection();
      await finish(run.battle.push(from, delta[0], delta[1])!);
      return;
    }
    let x = from.x + delta[0];
    const y = from.y + delta[1];
    if (run.battle.game.wrap) x = (x + WIDTH) % WIDTH;
    if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return;
    const to = { x, y };
    if (tutorial !== null && tutorial < 2) {
      const { a, b } = TUTORIAL_SWAP;
      const same = (p: Pos, q: Pos) => p.x === q.x && p.y === q.y;
      if (!((same(from, a) && same(to, b)) || (same(from, b) && same(to, a)))) {
        await view.playDenied(from, to);
        return;
      }
    }
    if (tutorial !== null && tutorial === 2) {
      await view.playDenied(from, to);
      return;
    }
    if (run.battle.energy < run.battle.swapCost) {
      await view.playDenied(from, to);
      return;
    }
    busy = true;
    const events = run.battle.swap(from, to);
    if (!events) {
      await view.playDenied(from, to);
      const exposed = run.battle.expose(from, to);
      if (exposed.length > 0) {
        view.reveal(exposed, run.battle.game.board);
        if (!save.tips.includes('fake')) {
          save.tips.push('fake');
          writeSave(save);
          showFightTip('它是伪装的！现在露出了真正的颜色。');
        }
      }
      busy = false;
      return;
    }
    if (selected) clearSelection();
    await finish(events);
  }

  async function perform(action: () => ReturnType<typeof run.battle.swap>): Promise<void> {
    busy = true;
    const events = action();
    if (!events) {
      chip.denied();
      busy = false;
      return;
    }
    selected = null;
    await finish(events);
  }

  async function endTurn(): Promise<void> {
    if (busy || run.battle.phase !== 'player') return;
    chip.unlock();
    busy = true;
    selected = null;
    view.highlight([]);
    endTurnButton.disabled = true;
    await finish(run.battle.endTurn());
  }

  async function finish(events: NonNullable<ReturnType<typeof run.battle.swap>>): Promise<void> {
    await view.play(events);
    syncHud();
    teachFrom(events);
    advanceTutorial(events);
    busy = false;
    renderIntent();
    renderHand();
    await afterAction();
  }

  /** Explains a rule the first time the player actually runs into it. */
  function teachFrom(events: NonNullable<ReturnType<typeof run.battle.swap>>): void {
    if (tutorial !== null) return;
    const once = (id: string, text: string) => {
      if (save.tips.includes(id)) return false;
      save.tips.push(id);
      writeSave(save);
      showFightTip(text);
      return true;
    };
    for (const event of events) {
      if (event.type === 'energy' && event.delta > 0 && once('energy', '黄宝石退回了 1 点能量：这一步等于免费。')) return;
      if (event.type === 'mark' && event.on && once('mark', '红框 = 准星。回合结束时每个红框都会打你，消掉它就少挨一下。')) return;
      if (event.type === 'transform' && event.cell.kind === 'brick' && run.battle.enemy.mechanic === 'push' && once('push', '按住砖块滑动就能推开它，花 1 能量。推出棋盘边缘还会砸中敌人！')) return;
      if (event.type === 'transform' && event.cell.kind === 'gem' && event.cell.fuse > 0 && once('plant', '宝石上的数字是炸弹倒计时。归零前消掉，炸弹会飞回去炸敌人！')) return;
      if (event.type === 'spawnBomb' && once('special', '消 4 颗以上会留下特殊宝石。下次消掉它，就会引爆！')) return;
      if (event.type === 'match' && event.chain >= 2 && once('chain', '连锁！掉落引发的消除，每层都更值钱。')) return;
    }
  }

  function paintTutorialBoard(color: number): void {
    const { game } = run.battle;
    game.forEachCell((cell, pos) => {
      cell.color = (pos.x + pos.y * 2) % 5;
      cell.kind = 'gem';
    });
    game.board[6][2]!.color = color;
    game.board[6][3]!.color = color;
    game.board[7][4]!.color = color;
    game.board[6][4]!.color = color === GEM_ATTACK ? GEM_SHIELD : GEM_ENERGY;
    view.showBoard(game.board);
    view.highlight([TUTORIAL_SWAP.a, TUTORIAL_SWAP.b]);
    console.assert(findMatches(game.board).length === 0, 'Tutorial board must start without matches');
  }

  function advanceTutorial(events: NonNullable<ReturnType<typeof run.battle.swap>>): void {
    if (tutorial === null) return;
    view.highlight([]);
    if (tutorial >= TUTORIAL_TEXT.length) {
      tutorial = null;
      save.seenHowTo = true;
      writeSave(save);
      return;
    }
    if (tutorial === 0 && events.some((e) => e.type === 'match')) {
      tutorial = 1;
      paintTutorialBoard(GEM_SHIELD);
    } else if (tutorial === 1 && events.some((e) => e.type === 'match')) {
      tutorial = 2;
    } else if (tutorial === 2 && events.some((e) => e.type === 'cardPlayed')) {
      tutorial = 3;
    }
    // The turn ending moves on from any step, even if a lucky refund left energy unspent.
    if (events.some((e) => e.type === 'turnStart')) tutorial = TUTORIAL_TEXT.length;
  }

  function beginTutorial(): void {
    const { battle } = run;
    tutorial = 0;
    // The first hand always holds the card the script teaches.
    if (!battle.hand.some((c) => c.def.id === 'punch')) {
      const index = battle.drawPile.findIndex((c) => c.def.id === 'punch');
      if (index >= 0) [battle.hand[0], battle.drawPile[index]] = [battle.drawPile[index], battle.hand[0]];
    }
    byId('toast').hidden = true;
    paintTutorialBoard(GEM_ATTACK);
    renderHand();
  }

  async function afterAction(): Promise<void> {
    const { battle } = run;
    if (battle.phase === 'won') {
      busy = true;
      chip.levelClear();
      await view.enemyDown();
      run.settle();
      recordProgress();
      busy = false;
      tutorial = null;
      showScore(run.lastReport!, () => {
        view.setFlipped(false);
        if (run.phase === 'victory') showEnd(true);
        else if (run.phase === 'cartridge') showCartridgePick(run.cartridgeOffers, (c) => {
          run.chooseCartridge(c);
          showMap();
        }, '选一张卡带');
        else showReward();
      });
      return;
    }
    if (battle.phase === 'lost') {
      busy = true;
      chip.levelFail();
      await view.playerDown();
      run.settle();
      recordProgress();
      busy = false;
      showEnd(false);
      return;
    }
    // With nothing left to spend, ending the turn is the only choice, so the game makes it.
    if (battle.energy < battle.swapCost && !battle.hand.some((card) => battle.canPlay(card)) && tutorial !== 0 && tutorial !== 1) {
      busy = true;
      await view.tweens.wait(450);
      busy = false;
      await endTurn();
    }
  }

  /** Banks what this run has earned straight away, so that quitting never loses it. */
  function recordProgress(): void {
    const { stats, cartridge } = run;
    if (stats.won && cartridge) {
      if (!save.wonWith.includes(cartridge.id)) save.wonWith.push(cartridge.id);
      save.best[cartridge.id] = Math.max(save.best[cartridge.id] ?? -1, run.level);
      if (run.level >= save.maxLevel) save.maxLevel = Math.min(MAX_LEVEL, run.level + 1);
    }
    for (const achievement of ACHIEVEMENTS) {
      if (save.ach.includes(achievement.id) || !achievement.test(stats, save.wonWith)) continue;
      save.ach.push(achievement.id);
      pendingAch.push(achievement.id);
    }
    writeSave(save);
  }

  function achievementBanners(): HTMLElement[] {
    const banners = pendingAch.map((id) => {
      const achievement = ACHIEVEMENTS.find((a) => a.id === id)!;
      const box = element('div', 'achieved');
      const opened = unlockNames(achievement.unlocks);
      box.append(element('b', '', `成就达成：${achievement.name}`), opened ? `解锁 ${opened}` : achievement.text);
      return box;
    });
    pendingAch = [];
    return banners;
  }

  function unlockNames(unlocks: (typeof ACHIEVEMENTS)[number]['unlocks']): string {
    const names = [
      ...(unlocks.cartridges ?? []).map((id) => `卡带「${CARTRIDGES.find((c) => c.id === id)!.name}」`),
      ...(unlocks.cards ?? []).map((id) => `牌「${(CARDS as Record<string, CardDef>)[id].name}」`),
      ...(unlocks.relics ?? []).map((id) => `配件「${RELIC_POOL.find((r) => r.id === id)!.name}」`),
      ...(unlocks.mods ?? []).map((id) => `改造「${GEM_MODS.find((m) => m.id === id)!.name}」`),
    ];
    return names.join('、');
  }

  function syncHud(): void {
    const { battle } = run;
    Object.assign(hud, { enemyHp: battle.enemyHp, enemyArmor: battle.enemyArmor, hp: battle.hp, shield: battle.shield, energy: battle.energy });
    view.setWrap(battle.game.wrap);
    view.setLit(battle.litCells());
    view.setBoardMarks(battle.laser?.y ?? null, battle.laser?.color ?? null, battle.weakSpot);
    view.setFlipped(battle.flipped);
    renderHeads();
    renderHud();
  }

  function beginFight(): void {
    overlay.hidden = true;
    panels.forEach((p) => (p.hidden = false));
    const { battle } = run;
    selected = null;
    if (!save.seenEnemies.includes(battle.enemy.art)) {
      save.seenEnemies.push(battle.enemy.art);
      writeSave(save);
    }
    byId('enemyName').textContent = battle.enemy.name;
    const label = battle.enemy.boss ? `第 ${run.chapter + 1} 章 BOSS` : battle.enemy.elite ? `${run.chapter + 1}-${run.step + 1} 精英` : `${run.chapter + 1}-${run.step + 1}`;
    byId('fightLabel').textContent = run.cartridge ? `${label} · ${run.cartridge.name}` : label;
    view.setEnemy(battle.enemy.art);
    view.showBoard(battle.game.board);
    chip.playMusic(trackFor(run.chapter, Boolean(battle.enemy.boss)));
    syncHud();
    renderIntent();
    renderHand();
    view.setWrap(battle.game.wrap);
    byId('toast').hidden = true;
    showPoster(() => view.enemyEntrance(Boolean(battle.enemy.boss)));
  }


  function showFightTip(text: string): void {
    const toast = byId('toast');
    toast.className = 'fightTip';
    toast.textContent = text;
    toast.hidden = false;
    window.clearTimeout(tipTimer);
    tipTimer = window.setTimeout(() => (toast.hidden = true), FIGHT_TIP_MS);
  }

  function showOverlay(...children: HTMLElement[]): void {
    byId('toast').hidden = true;
    window.clearTimeout(tipTimer);
    overlay.replaceChildren(...achievementBanners(), ...children);
    overlay.hidden = false;
    overlay.scrollTop = 0;
  }

  function offerButton(def: CardDef, onPick: () => void): HTMLButtonElement {
    const button = option(cardIcon(def.id), def.name, def.text, onPick, false, `${def.cost} 能量`);
    if (run.fits(def)) button.querySelector('b')!.appendChild(element('span', 'tag', `配合${run.cartridge!.name}`));
    return button;
  }

  /** An arcade results screen: each line rolls in with a tick, and then the rating stamps down. */
  function showScore(report: FightReport, then: () => void): void {
    const rows: [string, string][] = [
      ['回合数', String(report.turns)],
      ['受到伤害', String(report.hpLost)],
      ['最高连锁', `${report.maxChain} 层`],
      ['最大一击', String(report.maxHit)],
      ['金币', `+${report.coins}`],
    ];
    if (report.bonusCoins > 0) rows.push([`${report.rating} 级奖励`, `+${report.bonusCoins}`]);
    const board = element('div', 'board');
    const lines = rows.map(([label, value]) => {
      const line = element('div');
      line.append(element('span', '', label), element('span', '', value));
      board.appendChild(line);
      return line;
    });
    const stamp = element('div', `stamp ${report.rating}`, report.rating);
    const go = element('button', 'btn', '继续');
    const timers: number[] = [];
    go.addEventListener('click', () => {
      timers.forEach((id) => window.clearTimeout(id));
      then();
    });
    showOverlay(element('h2', '', `打败了${report.enemy}！`), board, stamp, go);
    if (FAST) {
      lines.forEach((line) => line.classList.add('on'));
      stamp.classList.add('on');
      return;
    }
    lines.forEach((line, i) => {
      timers.push(window.setTimeout(() => {
        line.classList.add('on');
        chip.scoreLine(i);
      }, SCORE_LINE_MS * (i + 1)));
    });
    timers.push(window.setTimeout(() => {
      stamp.classList.add('on');
      chip.stamp(report.rating === 'S' || report.rating === 'A');
    }, SCORE_LINE_MS * (lines.length + 2)));
  }

  /** A wanted poster drops in before each fight. A tap dismisses it. */
  function showPoster(onGone: () => void): void {
    const { enemy } = run.battle;
    if (FAST) {
      onGone();
      return;
    }
    const poster = byId('poster');
    const card = poster.querySelector('.posterCard')!;
    card.className = enemy.boss ? 'posterCard boss' : 'posterCard';
    byId('posterTag').textContent = enemy.boss ? '警 告' : enemy.elite ? '精 英 通 缉' : '通 缉';
    const art = byId<HTMLCanvasElement>('posterArt');
    const ctx = art.getContext('2d')!;
    ctx.clearRect(0, 0, 16, 16);
    drawEnemy(ctx, enemy.art);
    byId('posterName').textContent = enemy.name;
    byId('posterText').textContent = enemy.blurb;
    poster.hidden = false;
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      poster.hidden = true;
      poster.removeEventListener('click', close);
      window.clearTimeout(timer);
      onGone();
    };
    const timer = window.setTimeout(close, enemy.boss ? BOSS_POSTER_MS : POSTER_MS);
    poster.addEventListener('click', close);
    if (enemy.boss) chip.bossAppear();
    else chip.alarm();
  }

  function showReward(): void {
    if (run.offers.length === 0) {
      showRelicReward();
      return;
    }
    const list = element('div', 'offers');
    run.offers.forEach((def, index) => {
      list.appendChild(offerButton(def, () => {
        chip.unlock();
        chip.insertCartridge();
        run.choose(index);
        afterReward();
      }));
    });
    const skip = element('button', 'btn alt', '不拿');
    skip.addEventListener('click', () => {
      run.choose(null);
      afterReward();
    });
    showOverlay(element('h2', '', '选一张牌加入牌组'), statusLine(run), list, skip);
  }

  function afterReward(): void {
    if (run.phase === 'reward') showRelicReward();
    else if (run.phase === 'forge') showForge();
    else showMap();
  }

  function showRelicReward(): void {
    const list = element('div', 'offers');
    run.relicOffers.forEach((relic, index) => {
      list.appendChild(option(relicIcon(), relic.name, relic.text, () => {
        chip.coin();
        run.chooseRelic(index);
        afterReward();
      }));
    });
    if (run.relicOffers.length === 0) {
      run.chooseRelic(null);
      afterReward();
      return;
    }
    showOverlay(element('h2', '', '选一个配件'), element('p', '', '配件整局生效，可以带很多个。'), list);
  }

  function showForge(): void {
    const list = element('div', 'offers');
    run.modOffers.forEach((mod, index) => {
      list.appendChild(option(gemIcon(mod.color), mod.name, mod.text, () => {
        chip.insertCartridge();
        run.chooseMod(index);
        showMap();
      }));
    });
    const skip = element('button', 'btn alt', '不改了');
    skip.addEventListener('click', () => {
      run.chooseMod(null);
      showMap();
    });
    showOverlay(element('h2', '', '宝石工坊'), element('p', 'ask', '选一项，永久改造这局的棋盘'), statusLine(run), list, skip);
  }

  function relicIcon(): HTMLElement {
    const el = element('div', 'glyph', '◆');
    el.style.cssText = 'font-size:34px;color:#3cbcfc;text-align:center';
    return el;
  }

  function showMap(): void {
    panels.forEach((p) => (p.hidden = true));
    chip.playMusic(trackFor(run.chapter, false));
    save.run = run.serialize();
    writeSave(save);
    const list = element('div', 'offers');
    run.doors.forEach((door, index) => {
      list.appendChild(doorOption(door, () => {
        chip.unlock();
        chip.swap();
        run.enter(index);
        afterEnter();
      }));
    });
    const deck = element('button', 'linkBtn', '查看牌组和配件');
    deck.addEventListener('click', () => showDeck(showMap));
    const boss = run.chapterBoss().name;
    const progress = run.doors[0]?.kind === 'boss' ? `${boss}就在前面` : `第 ${run.step + 1} 步，走完 4 步见 BOSS：${boss}`;
    const title = element('h2', '', run.chapterInfo.name);
    showOverlay(title, element('p', '', progress), statusLine(run), ...runTags(), element('p', 'ask', run.doors.length > 1 ? '选一条路' : '继续前进'), list, deck);
  }

  /** Reminds the player which special rules apply to this run. */
  function runTags(): HTMLElement[] {
    const lines: string[] = [];
    if (run.mutator) lines.push(`故障规则「${run.mutator.name}」：${run.mutator.text}`);
    if (run.level > 0) lines.push(`故障等级 ${run.level}`);
    if (lines.length === 0) return [];
    const box = element('div', 'runTags');
    for (const line of lines) box.appendChild(element('div', '', line));
    return [box];
  }

  function afterEnter(): void {
    if (run.phase === 'battle') beginFight();
    else if (run.phase === 'rest') showRest();
    else if (run.phase === 'shop') showShop();
    else if (run.phase === 'event') showEvent();
    else if (run.phase === 'forge') showForge();
  }

  function showRest(): void {
    const list = element('div', 'offers');
    const heal = Math.round(run.maxHp * REST_HEAL_RATIO);
    const heart = element('div', 'glyph', '♥');
    heart.style.cssText = 'font-size:38px;color:#e83820;text-align:center';
    list.appendChild(option(heart, '睡一觉', `回复 ${heal} 点生命。`, () => {
      chip.heal();
      run.restHeal();
      showMap();
    }, run.hp >= run.maxHp));
    const x = element('div', 'glyph', '✕');
    x.style.cssText = 'font-size:34px;color:#8c8ca8;text-align:center';
    list.appendChild(option(x, '整理牌组', '扔掉一张牌，让好牌更容易抽到。', () => pickFromDeck('扔掉哪张牌？', (index) => {
      run.removeCard(index);
      run.leave();
      showMap();
    }, showRest), run.deck.length <= 4));
    showOverlay(element('h2', '', '休息处'), statusLine(run), list);
  }

  function pickFromDeck(title: string, onPick: (index: number) => void, back: () => void): void {
    const cancel = element('button', 'btn alt', '再想想');
    cancel.addEventListener('click', back);
    showOverlay(element('h2', '', title), deckPicker(run.deck, onPick), cancel);
  }

  function showShop(): void {
    const shop = run.shop!;
    const list = element('div', 'offers');
    shop.cards.forEach((item, index) => {
      const button = offerButton(item.card, () => {
        if (run.buyCard(index)) chip.coin();
        showShop();
      });
      button.disabled = item.sold || run.coins < item.price;
      button.querySelector('b')!.appendChild(element('span', 'tag', item.sold ? '已售' : `${item.price} 金币`));
      list.appendChild(button);
    });
    if (shop.relic) {
      const { relic, price, sold } = shop.relic;
      list.appendChild(option(relicIcon(), relic.name, relic.text, () => {
        if (run.buyRelic()) chip.coin();
        showShop();
      }, sold || run.coins < price, sold ? '已售' : `配件 ${price} 金币`));
    }
    if (shop.mod) {
      const { mod, price, sold } = shop.mod;
      list.appendChild(option(gemIcon(mod.color), mod.name, mod.text, () => {
        if (run.buyMod()) chip.coin();
        showShop();
      }, sold || run.coins < price, sold ? '已售' : `改造 ${price} 金币`));
    }
    const texts = shopTexts();
    const heal = element('button', 'btn alt', texts.heal);
    heal.disabled = run.coins < PRICE_HEAL || run.hp >= run.maxHp;
    heal.addEventListener('click', () => {
      if (run.buyHeal()) chip.heal();
      showShop();
    });
    const remove = element('button', 'btn alt', shop.removed ? '已删过牌' : texts.remove);
    remove.disabled = shop.removed || run.coins < PRICE_REMOVE || run.deck.length <= 4;
    remove.addEventListener('click', () => pickFromDeck('删掉哪张牌？', (index) => {
      if (run.buyRemoval(index)) chip.coin();
      showShop();
    }, showShop));
    const leave = element('button', 'btn', '离开商店');
    leave.addEventListener('click', () => {
      run.leave();
      showMap();
    });
    const row = element('div', 'row');
    row.append(heal, remove);
    showOverlay(element('h2', '', '商店'), statusLine(run), list, row, leave);
  }

  function showEvent(): void {
    const event = run.event!;
    const list = element('div', 'offers');
    for (const choice of event.choices) {
      const button = element('button', 'btn alt', choice.label);
      button.disabled = Boolean(choice.can && !choice.can(run));
      button.addEventListener('click', () => {
        chip.swap();
        const result = choice.apply(run);
        if (typeof result === 'string') {
          showEventResult(result);
        } else if (result.pickCard === 'remove') {
          pickFromDeck('移除哪张牌？', (index) => {
            run.removeCard(index);
            showEventResult('牌组更精简了。');
          }, showEvent);
        } else {
          showOverlay(element('h2', '', '复制哪张牌？'), deckPicker(run.deck, (index) => {
            const card = run.deck[index];
            run.deck.push(card);
            showEventResult(`多了一张「${card.name}」。`);
          }));
        }
      });
      list.appendChild(button);
    }
    showOverlay(element('h2', '', event.title), element('p', 'ask', event.text), statusLine(run), list);
  }

  function showEventResult(text: string): void {
    const go = element('button', 'btn', '继续');
    go.addEventListener('click', () => {
      run.leave();
      showMap();
    });
    showOverlay(element('p', 'big', text), statusLine(run), go);
  }

  function showCartridgePick(options: readonly BattleCartridge[], onPick: (c: BattleCartridge) => void, title: string): void {
    const list = element('div', 'offers');
    for (const cartridge of options) {
      const button = element('button', 'offer');
      const text = element('div');
      text.append(
        element('b', '', cartridge.name),
        element('em', 'pitch', cartridge.pitch),
        element('small', '', cartridge.text),
        element('small', 'starts', `起手牌：${cartridge.signature.join('、')}`),
      );
      button.append(cardIcon(cartridge.art), text);
      button.addEventListener('click', () => {
        chip.unlock();
        chip.insertCartridge();
        onPick(cartridge);
      });
      list.appendChild(button);
    }
    showOverlay(element('h2', '', title), element('p', '', '它决定这局的棋盘和起手牌。之后选牌时，配合它的牌会有标记。'), ...runTags(), list);
  }

  function howToChildren(): HTMLElement[] {
    const box = element('div', 'howto');
    box.append(element('div', '', '每回合 3 点能量。滑动交换花 1 点，打牌花牌上写的点数。'));
    for (const [color, , text] of GEM_LABELS) {
      const row = element('div', 'gemRow');
      row.append(gemIcon(color), element('div', '', text));
      box.appendChild(row);
    }
    box.append(element('div', '', '用卡牌炸掉的宝石，效果按 1.5 倍算。'));
    box.append(element('div', '', '消 4 颗以上会留下特殊宝石，下次消掉它就会引爆：4 颗清一行或一列，L 或 T 形炸一圈，直线 5 颗炸光同色。'));
    box.append(element('div', '', '敌人会先亮出下一步。带红色准星的宝石，在回合结束前消掉，攻击就落空。'));
    return [element('h2', '', '怎么玩'), box];
  }

  function showHowTo(then: () => void): void {
    const go = element('button', 'btn', '知道了');
    go.addEventListener('click', then);
    showOverlay(...howToChildren(), go);
  }

  function showTitle(): void {
    chip.playMusic(null);
    panels.forEach((p) => (p.hidden = true));
    const row = element('div', 'row');
    const start = element('button', 'btn', save.run ? '新的一局' : 'PRESS START');
    start.addEventListener('click', startRun);
    const saved = save.run ? BattleRun.restore(save.run, locksFor(save.ach)) : null;
    if (saved) {
      const resume = element('button', 'btn', '继续上一局');
      resume.addEventListener('click', () => {
        chip.unlock();
        run = saved;
        showMap();
      });
      row.append(resume);
    }
    const help = element('button', 'btn alt', '怎么玩');
    help.addEventListener('click', () => showHowTo(showTitle));
    const codex = element('button', 'btn alt', '图鉴');
    codex.addEventListener('click', showCodex);
    row.append(start, help, codex);
    const children = [element('h1', '', '金手指'), element('p', '', '坏掉的红白机里跑出了怪物。消除宝石攒资源，打出卡牌收拾它们。')];
    if (save.runs > 0) children.push(element('p', '', `已挑战 ${save.runs} 次 · 通关 ${save.wins} 次 · 最多赢 ${save.bestFight} 场`));
    showOverlay(...children, row);
  }

  function startRun(): void {
    chip.unlock();
    chip.insertCartridge();
    if (!save.seenHowTo) {
      launchRun(0);
      return;
    }
    if (save.maxLevel > 0) showLevelPick();
    else launchRun(0);
  }

  function showLevelPick(): void {
    const list = element('div', 'levels');
    for (let level = 0; level <= save.maxLevel; level++) {
      const button = element('button', level === save.maxLevel ? 'btn' : 'btn alt', level === 0 ? '普通' : `故障等级 ${level}`);
      button.addEventListener('click', () => launchRun(level));
      list.appendChild(button);
    }
    const rules = LEVELS.slice(0, save.maxLevel).map((text, i) => element('p', '', `等级 ${i + 1}：${text}（累计生效）`));
    showOverlay(element('h2', '', '选择难度'), ...rules, list);
  }

  function launchRun(level: number): void {
    save.run = null;
    writeSave(save);
    const seed = newSeed();
    const locks = locksFor(save.ach);
    if (!save.seenHowTo) {
      run = new BattleRun(seed, { firstEnemy: CHAPTERS[0].normals[0], locks });
      beginFight();
      beginTutorial();
      return;
    }
    const mutator = MUTATORS[seed % MUTATORS.length];
    run = new BattleRun(seed, { level, locks, mutator });
    showCartridgePick(run.cartridgeOffers, (c) => {
      run.installBeforeStart(c);
      beginFight();
    }, '选一张卡带');
  }

  function showCodex(): void {
    const locks = locksFor(save.ach);
    const box = element('div', 'codex');
    const entry = (icon: HTMLElement, title: string, text: string, open: boolean) => {
      const item = element('div', open ? 'entry' : 'entry locked');
      const body = element('div');
      body.append(element('b', '', title), element('small', '', text));
      item.append(icon, body);
      return item;
    };
    const question = () => element('div', 'glyph', '?');
    box.append(element('h3', '', `成就 ${save.ach.length}/${ACHIEVEMENTS.length}`));
    for (const a of ACHIEVEMENTS) {
      const done = save.ach.includes(a.id);
      const opened = unlockNames(a.unlocks);
      box.append(entry(element('div', 'glyph', done ? '★' : '☆'), a.name, opened ? `${a.text} → 解锁${opened}` : a.text, done));
    }
    box.append(element('h3', '', '卡带'));
    for (const c of CARTRIDGES) {
      const open = !locks.cartridges.has(c.id);
      const best = save.best[c.id];
      const record = best === undefined ? '还没用它通关' : best === 0 ? '已通关' : `通关至故障等级 ${best}`;
      box.append(entry(open ? cardIcon(c.art) : question(), open ? c.name : '???', open ? `${c.pitch} · ${record}` : `解锁条件：${unlockHint(c.id, 'cartridges')}`, open));
    }
    const cards = Object.values(CARDS) as CardDef[];
    box.append(element('h3', '', `卡牌 ${cards.filter((c) => !locks.cards.has(c.id)).length}/${cards.length}`));
    for (const c of cards) {
      const open = !locks.cards.has(c.id);
      box.append(entry(open ? cardIcon(c.id) : question(), open ? c.name : '???', open ? c.text : `解锁条件：${unlockHint(c.id, 'cards')}`, open));
    }
    box.append(element('h3', '', `配件 ${RELIC_POOL.filter((r) => !locks.relics.has(r.id)).length}/${RELIC_POOL.length}`));
    for (const r of RELIC_POOL) {
      const open = !locks.relics.has(r.id);
      box.append(entry(open ? element('div', 'glyph', '◆') : question(), open ? r.name : '???', open ? r.text : `解锁条件：${unlockHint(r.id, 'relics')}`, open));
    }
    const arts = [...new Map(ENEMIES.map((e) => [e.art, e])).values()];
    box.append(element('h3', '', `敌人 ${arts.filter((e) => save.seenEnemies.includes(e.art)).length}/${arts.length}`));
    for (const e of arts) {
      const seen = save.seenEnemies.includes(e.art);
      box.append(entry(seen ? enemyIcon(e.art) : question(), seen ? e.name : '???', seen ? e.blurb : '还没遇到。', seen));
    }
    const back = element('button', 'btn alt', '返回');
    back.addEventListener('click', showTitle);
    showOverlay(element('h2', '', '图鉴'), box, back);
  }

  function showEnd(victory: boolean): void {
    chip.playMusic(null);
    save.runs++;
    if (victory) save.wins++;
    save.bestFight = Math.max(save.bestFight, run.fightsWon);
    save.run = null;
    writeSave(save);
    panels.forEach((p) => (p.hidden = true));
    byId('toast').hidden = true;
    const again = element('button', 'btn', '再来一局');
    again.addEventListener('click', startRun);
    const summary = victory
      ? `修好了这台机器！赢了 ${run.fightsWon} 场，还剩 ${run.hp} 点生命。${run.level >= save.maxLevel - 1 && save.maxLevel <= MAX_LEVEL ? `已开启故障等级 ${save.maxLevel}。` : ''}`
      : `倒在${run.chapterInfo.name}的${run.battle.enemy.name}手下，赢了 ${run.fightsWon} 场。`;
    showOverlay(element('h2', '', victory ? '通关！' : '游戏结束'), element('p', 'big', summary), again);
  }

  function showDeck(back: (() => void) | null = null): void {
    if (busy) return;
    const list = element('div', 'deckList');
    if (run.cartridge) {
      const item = element('div');
      item.append(element('b', '', `卡带：${run.cartridge.name}`), run.cartridge.text);
      list.appendChild(item);
    }
    for (const relic of run.relics) {
      const item = element('div');
      item.append(element('b', '', `配件：${relic.name}`), relic.text);
      list.appendChild(item);
    }
    for (const mod of run.gemMods) {
      const item = element('div');
      item.append(element('b', '', `改造：${mod.name}`), mod.text);
      list.appendChild(item);
    }
    const counts = new Map<CardDef, number>();
    for (const def of run.deck) counts.set(def, (counts.get(def) ?? 0) + 1);
    for (const [def, n] of counts) {
      const item = element('div');
      item.append(element('b', '', `${def.name} ×${n}（${def.cost} 能量）`), def.text);
      list.appendChild(item);
    }
    const backBtn = element('button', 'btn alt', '返回');
    backBtn.addEventListener('click', () => {
      if (back) back();
      else overlay.hidden = true;
    });
    showOverlay(element('h2', '', `牌组 ${run.deck.length} 张`), element('p', '', '战斗中按钮上的数字：还没抽到的/已经用过的。'), list, backBtn);
  }

  endTurnButton.addEventListener('click', () => void endTurn());
  byId('deckBtn').addEventListener('click', () => showDeck());
  const soundBtn = byId<HTMLButtonElement>('soundBtn');
  const paintSound = () => (soundBtn.textContent = save.muted ? '静音' : '声音');
  soundBtn.addEventListener('click', () => {
    save.muted = !save.muted;
    chip.setMuted(save.muted);
    paintSound();
    writeSave(save);
  });
  paintSound();

  if (FAST) showTitle();
  else void playIntro(chip).then(showTitle);

  if (import.meta.env.DEV) {
    // Lets the automated tests inspect real state while playing through real input.
    (window as unknown as Record<string, unknown>).__gf = {
      get run() {
        return run;
      },
      get busy() {
        return busy;
      },
      view,
      chip,
      save,
      showMap,
      afterEnter,
      get tutorial() {
        return tutorial;
      },
      redraw() {
        syncHud();
        renderIntent();
        renderHand();
      },
    };
  }
}

void main();
