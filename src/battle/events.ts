import type { BattleRun } from './run';

export interface EventChoice {
  label: string;
  /** Greys the choice out when the player cannot take it. */
  can?(run: BattleRun): boolean;
  /** Returns the line shown after choosing. `pickCard` asks the player to choose one from the deck. */
  apply(run: BattleRun): string | { pickCard: 'remove' | 'copy' };
}

export interface EventDef {
  id: string;
  title: string;
  text: string;
  choices: EventChoice[];
}

const LEAVE: EventChoice = { label: '离开', apply: () => '你转身走了。' };

export const EVENTS: readonly EventDef[] = [
  {
    id: 'brokenCart',
    title: '坏掉的卡带',
    text: '地上有一盘烧焦的卡带，还在冒火花。硬插进去，也许能读出点什么。',
    choices: [
      {
        label: '硬插（失去 10 生命，得一张稀有牌）',
        apply: (run) => {
          run.lose(10);
          const card = run.randomCard(true);
          run.deck.push(card);
          return `一阵电击之后，你得到了「${card.name}」。`;
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'merchant',
    title: '神秘回收商',
    text: '“旧零件换新配件，童叟无欺。”他搓着手，盯着你的钱袋。',
    choices: [
      {
        label: '花 60 金币，换一个随机配件',
        can: (run) => run.coins >= 60,
        apply: (run) => {
          const relic = run.randomRelic();
          if (!relic) return '他翻了半天，什么也没找到。';
          run.coins -= 60;
          run.gainRelic(relic);
          return `你得到了配件「${relic.name}」：${relic.text}`;
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'oldGuide',
    title: '泛黄的攻略本',
    text: '翻开一页：“别带太多没用的牌。”很有道理。',
    choices: [
      { label: '照做：从牌组移除一张牌', can: (run) => run.deck.length > 4, apply: () => ({ pickCard: 'remove' }) },
      LEAVE,
    ],
  },
  {
    id: 'hotSpring',
    title: '机箱里的暖风口',
    text: '散热口吹出暖风，舒服得让人想睡。',
    choices: [
      {
        label: '睡一觉（回复 20 生命）',
        apply: (run) => {
          run.heal(20);
          return '你精神多了。';
        },
      },
      {
        label: '加固外壳（最大生命 +6）',
        apply: (run) => {
          run.maxHp += 6;
          run.heal(6);
          return '外壳更结实了。';
        },
      },
    ],
  },
  {
    id: 'slot',
    title: '街机老虎机',
    text: '投一次币，只有两种结果。',
    choices: [
      {
        label: '投币（失去 8 生命或得 70 金币，各一半）',
        apply: (run) => {
          if (run.flip()) {
            run.coins += 70;
            return '当啷当啷！70 金币！';
          }
          run.lose(8);
          return '机器漏电了，你失去 8 生命。';
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'copier',
    title: '卡带复制机',
    text: '一台老式复制机，只够再用一次。代价是有点烫手。',
    choices: [
      {
        label: '复制一张牌（失去 6 生命）',
        apply: (run) => {
          run.lose(6);
          return { pickCard: 'copy' };
        },
      },
      LEAVE,
    ],
  },
];
