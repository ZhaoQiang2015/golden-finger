import { PRICE_HEAL, PRICE_REMOVE, REST_HEAL_RATIO, SHOP_HEAL, type BattleRun, type MapNode } from './run';
import type { CardDef } from './cards';
import { drawEnemy } from './enemyArt';
import { drawCartridge, drawGem } from '../render/textures';
import type { EnemyArt } from './enemies';

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

export function cardIcon(id: string): HTMLCanvasElement {
  const canvas = element('canvas');
  canvas.width = 16;
  canvas.height = 16;
  drawCartridge(canvas.getContext('2d')!, id);
  return canvas;
}

function enemyIcon(art: EnemyArt): HTMLCanvasElement {
  const canvas = element('canvas');
  canvas.width = 16;
  canvas.height = 16;
  drawEnemy(canvas.getContext('2d')!, art);
  return canvas;
}

function glyph(text: string, color: string): HTMLElement {
  const el = element('div', 'glyph', text);
  el.style.cssText = `font-size:38px;color:${color};text-align:center`;
  return el;
}

/** An option button with an icon, a title and a line of text. */
export function option(icon: HTMLElement, title: string, text: string, onPick: () => void, disabled = false, tag?: string): HTMLButtonElement {
  const button = element('button', 'offer');
  const body = element('div');
  const heading = element('b', '', title);
  if (tag) heading.appendChild(element('span', 'tag up', tag));
  body.append(heading, element('small', '', text));
  button.append(icon, body);
  button.disabled = disabled;
  button.addEventListener('click', onPick);
  return button;
}

export function statusLine(run: BattleRun): HTMLElement {
  const line = element('div', 'runStats');
  line.append(element('span', 'hp', `生命 ${run.hp}/${run.maxHp}`), element('span', 'coins', `金币 ${run.coins}`), element('span', '', `牌 ${run.deck.length}`), element('span', '', `配件 ${run.relics.length}`));
  return line;
}

export function doorOption(door: MapNode, onPick: () => void): HTMLButtonElement {
  switch (door.kind) {
    case 'fight':
      return option(enemyIcon(door.enemy!.art), door.enemy!.name, `${door.enemy!.blurb}`, onPick, false, '战斗');
    case 'elite':
      return option(enemyIcon(door.enemy!.art), door.enemy!.name, `${door.enemy!.blurb} 赢了多给一个配件和金币。`, onPick, false, '精英');
    case 'boss':
      return option(enemyIcon(door.enemy!.art), door.enemy!.name, door.enemy!.blurb, onPick, false, 'BOSS');
    case 'rest':
      return option(glyph('♥', '#e83820'), '休息处', `回复 ${Math.round(REST_HEAL_RATIO * 100)}% 生命，或者扔掉一张牌。`, onPick);
    case 'shop':
      return option(glyph('$', '#fcc838'), '商店', '用金币买牌、买配件、删牌、回血。', onPick);
    case 'event':
      return option(glyph('?', '#d868f8'), '？？？', '不知道会遇到什么。', onPick);
    case 'forge':
      return option(glyph('◇', '#58d854'), '宝石工坊', '永久改造宝石：更痛、更多，或者干脆移除一种颜色。', onPick);
  }
}

export function shopTexts(): { heal: string; remove: string } {
  return { heal: `回复 ${SHOP_HEAL} 生命（${PRICE_HEAL} 金币）`, remove: `删掉一张牌（${PRICE_REMOVE} 金币）` };
}

/** Lists a deck so the player can choose one card. Duplicates are shown once. */
export function deckPicker(deck: readonly CardDef[], onPick: (index: number) => void): HTMLElement {
  const list = element('div', 'offers');
  const seen = new Set<CardDef>();
  deck.forEach((card, index) => {
    if (seen.has(card)) return;
    seen.add(card);
    const n = deck.filter((c) => c === card).length;
    list.appendChild(option(cardIcon(card.id), n > 1 ? `${card.name} ×${n}` : card.name, card.text, () => onPick(index)));
  });
  return list;
}

export function gemIcon(color: number): HTMLCanvasElement {
  const canvas = element('canvas');
  canvas.width = 22;
  canvas.height = 22;
  drawGem(canvas.getContext('2d')!, color);
  return canvas;
}

export { enemyIcon };
