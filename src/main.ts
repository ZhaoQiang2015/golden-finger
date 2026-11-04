import 'pixi.js/unsafe-eval';
import { Application } from 'pixi.js';
import { Chip } from './audio/chip';
import type { TrackId } from './audio/music';
import { ALL_CARTRIDGES, MAX_SLOTS } from './cartridges';
import { ARROWS, CHEATS, type CheatDef } from './core/cheats';
import type { Cartridge } from './core/game';
import { HEIGHT, WIDTH, type GameEvent, type Pos } from './core/types';
import { CheatRecognizer, type Direction } from './input/cheat';
import { GOLD, GREEN, RED } from './render/palette';
import { Renderer, VIEW_HEIGHT, VIEW_WIDTH } from './render/renderer';
import { drawBoss, drawCartridge } from './render/textures';
import { Run, type LevelOutcome, type Offer } from './run/run';
import {
  discoverCheat,
  loadSave,
  recordRun,
  revealNextPage,
  UNLOCKS,
  unlockedCartridges,
  writeSave,
  type SaveStore,
  type StrategyPage,
} from './run/save';
import { BOSSES, type Stage } from './run/stages';

const HINT_AFTER_MS = 6000;
const TOAST_MS = 3200;

function browserStore(): SaveStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function newSeed(): number {
  const fromUrl = new URLSearchParams(location.search).get('seed');
  return fromUrl ? Number(fromUrl) : Math.floor(Math.random() * 2 ** 31);
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function cartridgeIcon(id: string): HTMLCanvasElement {
  const canvas = element('canvas');
  canvas.width = 16;
  canvas.height = 16;
  drawCartridge(canvas.getContext('2d')!, id);
  return canvas;
}

/** A code with the unrevealed part hidden. */
function codeText(cheat: CheatDef, revealed: number): string {
  return cheat.code.map((d, i) => (i < revealed ? ARROWS[d] : '?')).join(' ');
}

function trackFor(stage: Stage): TrackId {
  if (stage.boss) return 'boss';
  return stage.world === 1 ? 'world1' : stage.world === 2 ? 'world2' : 'world3';
}

async function main(): Promise<void> {
  const app = new Application();
  await app.init({
    width: VIEW_WIDTH,
    height: VIEW_HEIGHT,
    background: 0x0c0c14,
    preference: 'webgl',
    antialias: false,
    roundPixels: true,
    resolution: 1,
  });
  document.getElementById('app')!.appendChild(app.canvas);

  const store = browserStore();
  const save = loadSave(store);
  const chip = new Chip();
  chip.setMuted(save.muted);
  const overlay = document.getElementById('overlay') as HTMLDivElement;
  const toast = document.getElementById('toast') as HTMLDivElement;
  const cheatInput = new CheatRecognizer();

  let run = new Run(newSeed(), { unlocked: unlockedCartridges(save) });
  let busy = false;
  let hintTimer = 0;
  let toastTimer = 0;

  const renderer = new Renderer(app, chip, {
    onAnyTouch: () => chip.unlock(),
    onSwipeBoard: (from, direction) => void handleSwipe(from, direction),
    onPadInput: (direction) => void handlePad(direction),
    onToggleSound: toggleSound,
  });
  renderer.setSoundLabel(save.muted);

  function persist(): void {
    writeSave(store, save);
  }

  function toggleSound(): void {
    save.muted = !save.muted;
    chip.setMuted(save.muted);
    renderer.setSoundLabel(save.muted);
    persist();
  }

  function showToast(message: string): void {
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.hidden = true), TOAST_MS);
  }

  function refreshHud(): void {
    if (!run.game) return;
    renderer.updateHud(run.game, {
      world: run.stage.label,
      lives: run.lives,
      target: run.stage.target,
      installed: run.installed,
      cheatCharges: run.cheatCharges,
      showCodeTip: save.discovered.length === 0,
    });
  }

  function scheduleHint(): void {
    window.clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => {
      const moves = run.game?.validMoves();
      if (moves?.length && !busy && run.phase === 'play' && overlay.hidden) renderer.showHint(moves[0].a, moves[0].b);
      scheduleHint();
    }, HINT_AFTER_MS);
  }

  function targetOf(from: Pos, direction: Direction): Pos | null {
    const delta = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[direction];
    let x = from.x + delta[0];
    const y = from.y + delta[1];
    if (run.game?.wrap) x = (x + WIDTH) % WIDTH;
    if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return null;
    return { x, y };
  }

  async function handleSwipe(from: Pos, direction: Direction): Promise<void> {
    const game = run.game;
    if (busy || !game || run.phase !== 'play') return;
    const to = targetOf(from, direction);
    if (!to) return;
    busy = true;
    const events = game.trySwap(from, to);
    if (!events) {
      await renderer.playDenied(from, to);
      busy = false;
      return;
    }
    await playAndContinue(events);
  }

  /** How many of the latest inputs begin a code this player already knows, to light them up. */
  function knownPrefix(): number {
    const inputs = cheatInput.inputs;
    let best = 0;
    for (const cheat of CHEATS) {
      if (!save.discovered.includes(cheat.id)) continue;
      for (let length = Math.min(inputs.length, cheat.code.length); length > best; length--) {
        const tail = inputs.slice(-length);
        if (tail.every((d, i) => d === cheat.code[i])) {
          best = length;
          break;
        }
      }
    }
    return best;
  }

  async function handlePad(direction: Direction): Promise<void> {
    if (busy || !run.game || run.phase !== 'play' || !overlay.hidden) return;
    const cheat = cheatInput.input(direction);
    renderer.setInputs(cheatInput.inputs, knownPrefix());
    if (!cheat) {
      chip.codeStep(cheatInput.inputs.length);
      return;
    }
    if (discoverCheat(save, cheat.id)) {
      persist();
      showToast(`发现作弊码：${cheat.name}！${cheat.blurb}`);
    }
    const events = run.useCheat(cheat.id);
    if (!events) {
      chip.denied();
      renderer.popBanner('NO CHARGE', RED, 2);
      refreshHud();
      return;
    }
    busy = true;
    await playAndContinue(events);
  }

  async function playAndContinue(events: GameEvent[]): Promise<void> {
    window.clearTimeout(hintTimer);
    await renderer.play(events);
    const outcome = run.checkOutcome();
    if (outcome === 'continue') refreshHud();
    await handleOutcome(outcome);
    busy = false;
    if (run.phase === 'play' && overlay.hidden) scheduleHint();
  }

  async function handleOutcome(outcome: LevelOutcome): Promise<void> {
    if (outcome === 'continue') return;
    window.clearTimeout(hintTimer);
    if (outcome === 'cleared') {
      chip.levelClear();
      await renderer.celebrate('CLEAR!', GREEN);
      showOffers('过关！选一张卡带');
    } else if (outcome === 'bossDefeated') {
      chip.levelClear();
      await renderer.celebrate('BOSS DOWN!', GOLD);
      showBossReward();
    } else if (outcome === 'failed') {
      chip.levelFail();
      await renderer.celebrate('MISS!', RED);
      beginStage();
    } else {
      if (outcome === 'victory') chip.levelClear();
      else chip.levelFail();
      await renderer.celebrate(outcome === 'victory' ? 'ALL CLEAR!' : 'GAME OVER', outcome === 'victory' ? GOLD : RED);
      showEnd(outcome === 'victory');
    }
  }

  function beginStage(): void {
    overlay.hidden = true;
    cheatInput.reset();
    renderer.setInputs([], 0);
    renderer.setBoss(run.stage.boss);
    renderer.showBoard(run.game!.board);
    refreshHud();
    chip.playMusic(trackFor(run.stage));
    renderer.announceStage(run.stage.label, run.stage.boss);
    scheduleHint();
  }

  function takeOffer(index: number, replaceSlot?: number): void {
    chip.unlock();
    chip.insertCartridge();
    run.pick(index, replaceSlot);
    beginStage();
  }

  function stageSummary(stage: Stage): HTMLElement[] {
    const lines: HTMLElement[] = [element('p', '', `下一关 ${stage.label}：${stage.moves} 步，目标 ${stage.target} 分`)];
    if (stage.boss) lines.push(element('p', 'warn', `警告！${stage.boss.title}：${stage.boss.blurb}`));
    else if (stage.note) lines.push(element('p', '', stage.note));
    return lines;
  }

  function offerButton(offer: Offer, index: number): HTMLButtonElement {
    const button = element('button', 'offer');
    const text = element('div');
    if (offer.kind === 'life') {
      const icon = element('div', 'glyph', '♥');
      icon.style.cssText = 'font-size:40px;color:#e83820;text-align:center';
      const title = element('b', '', '补给');
      text.append(title, element('small', '', '卡带都满级了。多一条命。'));
      button.append(icon, text);
      button.addEventListener('click', () => takeOffer(index));
      return button;
    }
    const title = element('b', '', offer.cartridge.name);
    title.appendChild(element('span', offer.kind === 'new' ? 'tag' : 'tag up', offer.kind === 'new' ? '新卡带' : `升到 ${offer.level} 级`));
    text.append(title, element('small', '', offer.cartridge.describe(offer.level)));
    button.append(cartridgeIcon(offer.cartridge.id), text);
    button.addEventListener('click', () => {
      if (offer.kind === 'new' && run.slotsFull) showReplace(index, offer.cartridge);
      else takeOffer(index);
    });
    return button;
  }

  function showOffers(title: string): void {
    overlay.replaceChildren();
    const list = element('div', 'offers');
    run.offers.forEach((offer, i) => list.appendChild(offerButton(offer, i)));
    overlay.append(element('h2', '', title), ...stageSummary(run.stage), list);
    overlay.hidden = false;
    overlay.scrollTop = 0;
  }

  function showReplace(index: number, incoming: Cartridge): void {
    overlay.replaceChildren();
    const list = element('div', 'offers');
    run.installed.forEach((entry, slot) => {
      const button = element('button', 'offer slot');
      const text = element('div');
      text.append(element('b', '', `拔掉 ${entry.def.name}（${entry.level} 级）`), element('small', '', entry.def.describe(entry.level)));
      button.append(cartridgeIcon(entry.def.id), text);
      button.addEventListener('click', () => takeOffer(index, slot));
      list.appendChild(button);
    });
    const back = element('button', 'btn alt', '再想想');
    back.addEventListener('click', () => showOffers('选一张卡带'));
    overlay.append(
      element('h2', '', `${MAX_SLOTS} 个插槽都满了`),
      element('p', '', `要插上「${incoming.name}」，得拔掉一张。被拔掉的卡带等级会清零。`),
      list,
      back,
    );
    overlay.scrollTop = 0;
  }

  function pageLines(page: StrategyPage | null): HTMLElement[] {
    if (!page) return [];
    const cheat = CHEATS.find((c) => c.id === page.id)!;
    return [element('p', '', '你捡到一页旧攻略，上面写着：'), element('div', 'code', codeText(cheat, page.revealed))];
  }

  function showBossReward(): void {
    const page = revealNextPage(save);
    persist();
    overlay.replaceChildren();
    const button = element('button', 'btn', '继续');
    button.addEventListener('click', () => showOffers('选一张卡带'));
    overlay.append(element('h2', '', 'Boss 倒下了！'), element('p', 'big', '奖励：+1 条命，+1 次作弊机会'), ...pageLines(page), button);
    overlay.hidden = false;
    overlay.scrollTop = 0;
  }

  function showTitle(): void {
    chip.playMusic(null);
    overlay.replaceChildren();
    const row = element('div', 'row');
    const start = element('button', 'btn', 'PRESS START');
    start.addEventListener('click', startRun);
    const codex = element('button', 'btn alt', '图鉴');
    codex.addEventListener('click', showCodex);
    row.append(start, codex);
    overlay.append(element('h1', '', '金手指'), element('p', '', '这台红白机坏了。滑动交换宝石，插上卡带，把它彻底玩坏。'));
    if (save.bestScore > 0) overlay.append(element('p', '', `最高分 ${save.bestScore} · 已玩 ${save.runs} 局`));
    overlay.append(row);
    overlay.hidden = false;
    overlay.scrollTop = 0;
  }

  function startRun(): void {
    chip.unlock();
    chip.insertCartridge();
    run = new Run(newSeed(), { unlocked: unlockedCartridges(save) });
    cheatInput.reset();
    renderer.setInputs([], 0);
    overlay.replaceChildren();
    const list = element('div', 'offers');
    run.offers.forEach((offer, i) => list.appendChild(offerButton(offer, i)));
    overlay.append(
      element('h2', '', '选第一张卡带'),
      element('p', '', `一局 ${run.stages.length} 关，3 个世界，每个世界的最后一关有 Boss。`),
      list,
    );
    overlay.hidden = false;
    overlay.scrollTop = 0;
  }

  function showCodex(): void {
    overlay.replaceChildren();
    const box = element('div', 'codex');
    box.append(element('h3', '', `卡带 ${unlockedCartridges(save).length}/${ALL_CARTRIDGES.length}`));
    const unlocked = unlockedCartridges(save);
    for (const cartridge of ALL_CARTRIDGES) {
      const isOpen = unlocked.includes(cartridge);
      const entry = element('div', isOpen ? 'entry' : 'entry locked');
      const text = element('div');
      if (isOpen) {
        text.append(element('b', '', cartridge.name), element('small', '', cartridge.describe(1)));
        entry.append(cartridgeIcon(cartridge.id), text);
      } else {
        const requirement = UNLOCKS.find((u) => u.cartridgeId === cartridge.id)?.requirement ?? '';
        text.append(element('b', '', '???'), element('small', '', `解锁条件：${requirement}`));
        entry.append(element('div', 'glyph', '?'), text);
      }
      box.appendChild(entry);
    }
    box.append(element('h3', '', `作弊码 ${save.discovered.length}/${CHEATS.length}`));
    for (const cheat of CHEATS) {
      const known = save.discovered.includes(cheat.id);
      const shown = known ? cheat.code.length : (save.hints[cheat.id] ?? 0);
      const entry = element('div', known ? 'entry' : 'entry locked');
      const text = element('div');
      text.append(
        element('b', '', known ? cheat.name : '???'),
        element('small', '', known ? cheat.blurb : shown > 0 ? '攻略页上写了一半。试着补全它。' : '继续探索，或者试试你记得的老秘籍。'),
        element('small', 'code', shown > 0 ? codeText(cheat, shown) : ''),
      );
      entry.append(element('div', 'glyph', known ? '★' : '?'), text);
      box.appendChild(entry);
    }
    box.append(element('h3', '', 'Boss'));
    Object.values(BOSSES).forEach((boss, index) => {
      const beaten = index < save.bestBossStreak;
      const entry = element('div', beaten ? 'entry' : 'entry locked');
      const text = element('div');
      if (beaten) {
        const canvas = element('canvas');
        canvas.width = 16;
        canvas.height = 16;
        drawBoss(canvas.getContext('2d')!, boss.id);
        text.append(element('b', '', boss.title), element('small', '', boss.blurb));
        entry.append(canvas, text);
      } else {
        text.append(element('b', '', '???'), element('small', '', '还没有打败它。'));
        entry.append(element('div', 'glyph', '?'), text);
      }
      box.appendChild(entry);
    });
    const back = element('button', 'btn alt', '返回');
    back.addEventListener('click', showTitle);
    overlay.append(element('h2', '', '图鉴'), box, back);
    overlay.scrollTop = 0;
  }

  function showEnd(victory: boolean): void {
    chip.playMusic(null);
    const unlocked = recordRun(save, { score: run.totalScore, bossesDefeated: run.bossesDefeated, victory });
    // A first failure teaches the most famous code, so nobody finishes without a way in.
    const page = victory || save.discovered.length > 0 ? null : revealNextPage(save);
    persist();
    overlay.replaceChildren();
    const button = element('button', 'btn', '再来一局');
    button.addEventListener('click', startRun);
    const title = element('button', 'btn alt', '回到标题');
    title.addEventListener('click', showTitle);
    const row = element('div', 'row');
    row.append(button, title);
    const summary = victory
      ? `总分 ${run.totalScore}，还剩 ${run.lives} 条命。这台游戏机被你彻底玩坏了。`
      : `倒在了 ${run.stage.label}，击败 ${run.bossesDefeated} 个 Boss，总分 ${run.totalScore}。`;
    overlay.append(element('h2', '', victory ? '通关！' : '游戏结束'), element('p', 'big', summary));
    if (unlocked.length > 0) overlay.append(element('p', 'warn', `解锁新卡带：${unlocked.map((c) => c.name).join('、')}`));
    overlay.append(...pageLines(page), row);
    overlay.hidden = false;
    overlay.scrollTop = 0;
  }

  // Desktop players can enter codes with the arrow keys.
  window.addEventListener('keydown', (e) => {
    const direction = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const)[e.key as 'ArrowUp'];
    if (direction) {
      chip.unlock();
      void handlePad(direction);
    }
  });

  showTitle();

  if (import.meta.env.DEV) {
    // Lets the automated tests play the real game through real input.
    (window as unknown as Record<string, unknown>).__goldenFinger = {
      get run() {
        return run;
      },
      get busy() {
        return busy;
      },
      renderer,
      chip,
      save,
      showOffers,
    };
  }
}

void main();
