export type EnemyAction =
  /** Plain damage, which only shield stops. */
  | { kind: 'attack'; damage: number; hits?: number }
  /** Crosshairs on random gems. Each one left at the end of the turn fires. */
  | { kind: 'aim'; count: number; damage: number }
  /** Crosshairs down a whole column. */
  | { kind: 'column'; damage: number }
  | { kind: 'wall'; count: number; hp: number }
  | { kind: 'infect'; count: number }
  /** A tank rolls down from the top two rows a turn and hits hard if it reaches the bottom. */
  | { kind: 'tank'; hp: number; damage: number }
  | { kind: 'buff'; strength: number }
  | { kind: 'heal'; amount: number }
  /** Soaks up damage until it is broken. */
  | { kind: 'armor'; amount: number }
  /** Junk cards shuffled into the discard pile, which clog later hands. */
  | { kind: 'jam'; count: number }
  /** The player starts next turn with less energy. */
  | { kind: 'drain'; amount: number }
  /** Time bombs stuck to gems. Clearing one throws it back; left alone it goes off. */
  | { kind: 'plant'; count: number; fuse: number; damage: number }
  /** Hits back with a share of what the player did this turn: damage as damage, shield as armor. */
  | { kind: 'mirror'; ratio: number }
  /** A beam along one row: each gem of the named colour on that row adds to the hit. */
  | { kind: 'laser'; damage: number }
  /** Guarding halves damage it takes this turn; open doubles it. */
  | { kind: 'stance'; mode: 'guard' | 'open' }
  /** Gems wearing the wrong colour until a failed swap exposes them. */
  | { kind: 'disguise'; count: number }
  /** Turns the whole lowest open row to stone. */
  | { kind: 'rise'; hp: number }
  /** Changes one rule of the game for the coming turn. */
  | { kind: 'decree' }
  /** Makes cards in the player's deck cost 1 more for this fight. */
  | { kind: 'curse'; count: number }
  /** Takes a card out of the deck for this fight. */
  | { kind: 'steal' }
  /** The final boss attacks the game itself. */
  | { kind: 'meta'; effect: 'crash' | 'flip' | 'lie' };

/** A rule that changes how the whole fight is played. */
export type EnemyMechanic = 'push' | 'dark' | 'weakspot' | 'plague' | 'heads';

export interface EnemyHead {
  name: string;
  /** Gems of this colour wound this head. */
  color: number;
  hp: number;
  actions: EnemyAction[];
}

export type EnemyArt =
  | 'brick' | 'bug' | 'virus' | 'tank' | 'sniper' | 'germ' | 'crab' | 'knight' | 'glitch' | 'wasp'
  | 'ghost' | 'golem' | 'phantom' | 'mage' | 'hydra' | 'brickking' | 'hive' | 'twins';

export interface EnemyDef {
  id: string;
  name: string;
  art: EnemyArt;
  hp: number;
  boss?: boolean;
  elite?: boolean;
  /** Each entry is one turn; the list repeats. */
  pattern: EnemyAction[][];
  /** Replaces the pattern once health drops below half. */
  enraged?: EnemyAction[][];
  blurb: string;
  mechanic?: EnemyMechanic;
  /** For `heads`: each one adds its actions to the enemy's turn until it is destroyed. */
  heads?: EnemyHead[];
  startArmor?: number;
  startStrength?: number;
}

export const VIRUS_DAMAGE = 2;

const brick: EnemyDef = {
  id: 'brick', name: '砖头怪', art: 'brick', hp: 110, mechanic: 'push',
  blurb: '推箱子！滑动砖块能推开它（花 1 能量），推出棋盘边缘会砸中砖头怪。',
  pattern: [
    [{ kind: 'attack', damage: 20 }],
    [{ kind: 'wall', count: 4, hp: 1 }, { kind: 'attack', damage: 12 }],
    [{ kind: 'attack', damage: 28 }],
  ],
};
const sniper: EnemyDef = {
  id: 'sniper', name: '瞄准虫', art: 'sniper', hp: 140,
  blurb: '会打准星，也会放激光：激光扫过一整行，那行里指定颜色的宝石越多越痛。把它们换走！',
  pattern: [
    [{ kind: 'aim', count: 4, damage: 8 }],
    [{ kind: 'laser', damage: 9 }],
    [{ kind: 'aim', count: 6, damage: 7 }],
    [{ kind: 'laser', damage: 11 }],
  ],
};
const crab: EnemyDef = {
  id: 'crab', name: '铠甲蟹', art: 'crab', hp: 120, mechanic: 'weakspot',
  blurb: '棋盘上有一个会移动的弱点格。在那里消除，直接打穿它的护甲并重创它！',
  pattern: [
    [{ kind: 'armor', amount: 18 }, { kind: 'attack', damage: 10 }],
    [{ kind: 'attack', damage: 22 }],
    [{ kind: 'armor', amount: 24 }],
    [{ kind: 'attack', damage: 14, hits: 2 }],
  ],
};
const knight: EnemyDef = {
  id: 'knight', name: '钢铁骑士', art: 'knight', hp: 230, elite: true,
  blurb: '精英。看它的架势：架盾时伤害减半，露破绽时伤害翻倍。把大招留到破绽回合。',
  pattern: [
    [{ kind: 'stance', mode: 'guard' }, { kind: 'attack', damage: 24 }],
    [{ kind: 'stance', mode: 'open' }, { kind: 'wall', count: 3, hp: 1 }],
    [{ kind: 'stance', mode: 'guard' }, { kind: 'attack', damage: 14, hits: 2 }],
    [{ kind: 'stance', mode: 'open' }, { kind: 'buff', strength: 3 }, { kind: 'attack', damage: 12 }],
  ],
};
const general: EnemyDef = {
  id: 'general', name: '铁履将军', art: 'tank', hp: 330, boss: true,
  blurb: '坦克每回合下压两行，到底就重击你。在它旁边消除或炸掉它。半血后全面进攻。',
  pattern: [
    [{ kind: 'tank', hp: 2, damage: 30 }],
    [{ kind: 'column', damage: 5 }],
    [{ kind: 'attack', damage: 30 }],
    [{ kind: 'tank', hp: 2, damage: 30 }, { kind: 'attack', damage: 14 }],
  ],
  enraged: [
    [{ kind: 'column', damage: 5 }, { kind: 'attack', damage: 14 }],
    [{ kind: 'tank', hp: 3, damage: 35 }, { kind: 'wall', count: 3, hp: 1 }],
    [{ kind: 'attack', damage: 18, hits: 2 }],
    [{ kind: 'aim', count: 6, damage: 8 }, { kind: 'buff', strength: 2 }],
  ],
};

const germ: EnemyDef = {
  id: 'germ', name: '病毒团', art: 'germ', hp: 180, mechanic: 'plague',
  blurb: '病毒只沿一种颜色蔓延，屏幕上会告诉你是哪种。先把病毒旁边的那种宝石消掉！',
  pattern: [
    [{ kind: 'infect', count: 4 }],
    [{ kind: 'attack', damage: 26 }],
    [{ kind: 'infect', count: 3 }, { kind: 'attack', damage: 14 }],
    [{ kind: 'buff', strength: 3 }, { kind: 'heal', amount: 15 }],
  ],
};
const glitch: EnemyDef = {
  id: 'glitch', name: '故障精灵', art: 'glitch', hp: 165,
  blurb: '它让部分宝石显示假颜色！看着能消却换不动的，就是伪装的，换一下会现形（不花能量）。',
  pattern: [
    [{ kind: 'disguise', count: 10 }, { kind: 'attack', damage: 15 }],
    [{ kind: 'drain', amount: 1 }, { kind: 'attack', damage: 20 }],
    [{ kind: 'disguise', count: 14 }, { kind: 'jam', count: 1 }],
    [{ kind: 'jam', count: 1 }, { kind: 'attack', damage: 24 }],
  ],
};
const wasp: EnemyDef = {
  id: 'wasp', name: '炸弹蜂', art: 'wasp', hp: 150,
  blurb: '把定时炸弹粘在宝石上。趁数字归零前消掉它，炸弹会飞回去炸它自己！',
  pattern: [
    [{ kind: 'plant', count: 3, fuse: 2, damage: 9 }],
    [{ kind: 'attack', damage: 8, hits: 3 }],
    [{ kind: 'plant', count: 4, fuse: 2, damage: 9 }],
    [{ kind: 'attack', damage: 10, hits: 2 }],
  ],
};
const ghost: EnemyDef = {
  id: 'ghost', name: '暗影管家', art: 'ghost', hp: 300, elite: true, mechanic: 'dark',
  blurb: '精英。它关了灯！只能看清一小片棋盘。消除和爆炸会照亮周围，准星始终看得见。',
  pattern: [
    [{ kind: 'drain', amount: 1 }, { kind: 'aim', count: 6, damage: 6 }],
    [{ kind: 'armor', amount: 28 }, { kind: 'attack', damage: 14 }],
    [{ kind: 'attack', damage: 16, hits: 2 }],
    [{ kind: 'infect', count: 3 }, { kind: 'jam', count: 1 }],
  ],
};
const queen: EnemyDef = {
  id: 'queen', name: '病毒女王', art: 'virus', hp: 430, boss: true,
  blurb: '她会感染你的牌，被感染的牌多花 1 能量。病毒铺满棋盘时更危险，先清病毒还是先打她？',
  pattern: [
    [{ kind: 'infect', count: 5 }],
    [{ kind: 'curse', count: 2 }, { kind: 'attack', damage: 24 }],
    [{ kind: 'infect', count: 4 }, { kind: 'heal', amount: 20 }],
    [{ kind: 'curse', count: 1 }, { kind: 'attack', damage: 16, hits: 2 }],
  ],
  enraged: [
    [{ kind: 'infect', count: 5 }, { kind: 'attack', damage: 18 }],
    [{ kind: 'aim', count: 7, damage: 6 }, { kind: 'buff', strength: 2 }],
    [{ kind: 'attack', damage: 20, hits: 2 }],
  ],
};

const golem: EnemyDef = {
  id: 'golem', name: '岩石巨像', art: 'golem', hp: 250,
  blurb: '石头从棋盘底部一排排长上来，可用的空间越来越小。在石头旁边消除才能敲碎。',
  pattern: [
    [{ kind: 'rise', hp: 2 }, { kind: 'attack', damage: 14 }],
    [{ kind: 'armor', amount: 30 }, { kind: 'attack', damage: 20 }],
    [{ kind: 'rise', hp: 2 }, { kind: 'attack', damage: 22 }],
    [{ kind: 'attack', damage: 32 }],
  ],
};
const phantom: EnemyDef = {
  id: 'phantom', name: '残影', art: 'phantom', hp: 210,
  blurb: '你的镜像。它会把你这回合打出的伤害还给你，护盾变成它的护甲。打得越狠，挨得越痛。',
  pattern: [
    [{ kind: 'mirror', ratio: 0.6 }, { kind: 'attack', damage: 6 }],
    [{ kind: 'mirror', ratio: 0.6 }, { kind: 'jam', count: 1 }],
    [{ kind: 'attack', damage: 14 }],
    [{ kind: 'mirror', ratio: 0.8 }, { kind: 'attack', damage: 6 }],
  ],
};
const mage: EnemyDef = {
  id: 'mage', name: '像素法师', art: 'mage', hp: 230,
  blurb: '每回合改写一条游戏规则。看清这回合的规则，再决定怎么打。',
  pattern: [
    [{ kind: 'decree' }, { kind: 'attack', damage: 16 }],
    [{ kind: 'decree' }, { kind: 'column', damage: 4 }],
    [{ kind: 'decree' }, { kind: 'buff', strength: 3 }, { kind: 'armor', amount: 20 }],
    [{ kind: 'decree' }, { kind: 'attack', damage: 28 }],
  ],
};
const hydra: EnemyDef = {
  id: 'hydra', name: '三头机械蛇', art: 'hydra', hp: 400, elite: true, mechanic: 'heads',
  blurb: '精英。三个头各管一招，红、蓝、紫宝石分别伤对应的头。砍掉一个，它就少一招。',
  pattern: [[{ kind: 'buff', strength: 1 }]],
  heads: [
    { name: '红头', color: 0, hp: 60, actions: [{ kind: 'attack', damage: 14, hits: 2 }] },
    { name: '蓝头', color: 1, hp: 60, actions: [{ kind: 'aim', count: 3, damage: 7 }] },
    { name: '紫头', color: 4, hp: 60, actions: [{ kind: 'infect', count: 2 }] },
  ],
};
const finalBug: EnemyDef = {
  id: 'finalBug', name: '终极错误', art: 'bug', hp: 560, boss: true,
  blurb: '这台机器最深处的错误。别相信屏幕上的任何东西。',
  pattern: [
    [{ kind: 'jam', count: 2 }, { kind: 'attack', damage: 22 }],
    [{ kind: 'steal' }, { kind: 'wall', count: 3, hp: 2 }],
    [{ kind: 'meta', effect: 'flip' }, { kind: 'tank', hp: 3, damage: 35 }, { kind: 'drain', amount: 1 }],
    [{ kind: 'attack', damage: 34 }],
  ],
  enraged: [
    [{ kind: 'meta', effect: 'crash' }, { kind: 'infect', count: 5 }, { kind: 'attack', damage: 22 }],
    [{ kind: 'meta', effect: 'lie' }, { kind: 'aim', count: 7, damage: 5 }, { kind: 'drain', amount: 1 }],
    [{ kind: 'steal' }, { kind: 'attack', damage: 12, hits: 3 }],
    [{ kind: 'meta', effect: 'flip' }, { kind: 'buff', strength: 4 }, { kind: 'armor', amount: 40 }],
  ],
};

const brickKing: EnemyDef = {
  id: 'brickKing', name: '砖王', art: 'brickking', hp: 320, boss: true, mechanic: 'push',
  blurb: '把棋盘砌成迷宫。滑动砖块能推开它，推出边缘就砸中砖王！',
  pattern: [
    [{ kind: 'wall', count: 6, hp: 2 }],
    [{ kind: 'attack', damage: 22 }],
    [{ kind: 'wall', count: 4, hp: 2 }, { kind: 'attack', damage: 14 }],
    [{ kind: 'attack', damage: 30 }],
  ],
  enraged: [
    [{ kind: 'wall', count: 6, hp: 2 }, { kind: 'attack', damage: 16 }],
    [{ kind: 'armor', amount: 25 }, { kind: 'attack', damage: 20 }],
    [{ kind: 'attack', damage: 14, hits: 3 }],
  ],
};
const hive: EnemyDef = {
  id: 'hive', name: '蜂后', art: 'hive', hp: 420, boss: true,
  blurb: '多段攻击加准星，单靠一次大护盾挡不住。',
  pattern: [
    [{ kind: 'attack', damage: 8, hits: 4 }],
    [{ kind: 'aim', count: 6, damage: 6 }, { kind: 'jam', count: 1 }],
    [{ kind: 'buff', strength: 2 }, { kind: 'armor', amount: 25 }],
    [{ kind: 'attack', damage: 10, hits: 3 }],
  ],
  enraged: [
    [{ kind: 'attack', damage: 9, hits: 4 }],
    [{ kind: 'aim', count: 7, damage: 6 }, { kind: 'drain', amount: 1 }],
    [{ kind: 'attack', damage: 12, hits: 3 }],
  ],
};
const twins: EnemyDef = {
  id: 'twins', name: '双核处理器', art: 'twins', hp: 540, boss: true,
  blurb: '两颗核心轮流运转：一回合猛攻，一回合加固。抓住它的空档。',
  pattern: [
    [{ kind: 'attack', damage: 32 }],
    [{ kind: 'armor', amount: 40 }, { kind: 'buff', strength: 2 }],
    [{ kind: 'attack', damage: 14, hits: 2 }, { kind: 'drain', amount: 1 }],
    [{ kind: 'armor', amount: 40 }, { kind: 'jam', count: 2 }],
  ],
  enraged: [
    [{ kind: 'attack', damage: 34 }],
    [{ kind: 'column', damage: 4 }, { kind: 'armor', amount: 30 }],
    [{ kind: 'attack', damage: 12, hits: 3 }],
  ],
};

export interface Chapter {
  name: string;
  normals: readonly EnemyDef[];
  elite: EnemyDef;
  /** One is chosen for each run, so the player cannot prepare for the same boss every time. */
  bosses: readonly EnemyDef[];
}

/** Later chapters are the main difficulty dial: every enemy in one is scaled together. */
const CHAPTER_HP = [1.55, 2, 2.6];
const CHAPTER_DAMAGE = [1.45, 1.85, 2.2];

function scaleAction(action: EnemyAction, factor: number): EnemyAction {
  return 'damage' in action ? { ...action, damage: Math.round(action.damage * factor) } : action;
}

/** No single turn, left unanswered, may take a full-health player out in one go. */
const MAX_TURN_DAMAGE = 62;

function turnDamage(turn: EnemyAction[]): number {
  return turn.reduce((sum, a) => {
    if (a.kind === 'attack') return sum + a.damage * (a.hits ?? 1);
    if (a.kind === 'aim') return sum + a.damage * a.count;
    if (a.kind === 'column') return sum + a.damage * 8;
    if (a.kind === 'laser') return sum + a.damage * 4; // A row rarely holds more of one colour.
    return sum;
  }, 0);
}

function scaled(enemy: EnemyDef, chapter: number): EnemyDef {
  const damage = CHAPTER_DAMAGE[chapter];
  const turns = (list: EnemyAction[][]) =>
    list.map((turn) => {
      const raised = turn.map((a) => scaleAction(a, damage));
      const total = turnDamage(raised);
      if (total <= MAX_TURN_DAMAGE) return raised;
      const scale = MAX_TURN_DAMAGE / total;
      return raised.map((a) => ('damage' in a ? { ...a, damage: Math.floor(a.damage * scale) } : a));
    });
  return {
    ...enemy,
    hp: Math.round(enemy.hp * CHAPTER_HP[chapter]),
    pattern: turns(enemy.pattern),
    enraged: enemy.enraged && turns(enemy.enraged),
    heads: enemy.heads?.map((head) => ({
      ...head,
      hp: Math.round(head.hp * CHAPTER_HP[chapter]),
      actions: head.actions.map((a) => scaleAction(a, damage)),
    })),
  };
}

function chapter(index: number, name: string, normals: EnemyDef[], elite: EnemyDef, bosses: EnemyDef[]): Chapter {
  return {
    name,
    normals: normals.map((e) => scaled(e, index)),
    elite: scaled(elite, index),
    bosses: bosses.map((e) => scaled(e, index)),
  };
}

export const CHAPTERS: readonly Chapter[] = [
  chapter(0, '第一章 · 卡带仓库', [brick, sniper, crab], knight, [general, brickKing]),
  chapter(1, '第二章 · 故障主板', [germ, glitch, wasp], ghost, [queen, hive]),
  chapter(2, '第三章 · 机器深处', [golem, phantom, mage], hydra, [finalBug, twins]),
];

export const ENEMIES: readonly EnemyDef[] = CHAPTERS.flatMap((c) => [...c.normals, c.elite, ...c.bosses]);

/** Elites can turn up changed, so that the same one can demand a different answer. */
export const MUTATIONS: readonly { id: string; prefix: string; note: string; apply(e: EnemyDef): EnemyDef }[] = [
  { id: 'armored', prefix: '重甲', note: '一开始就有厚护甲。', apply: (e) => ({ ...e, startArmor: Math.round(e.hp * 0.2) }) },
  { id: 'frenzied', prefix: '狂暴', note: '攻击力更高。', apply: (e) => ({ ...e, startStrength: 4 }) },
  { id: 'huge', prefix: '巨型', note: '血量多 30%。', apply: (e) => ({ ...e, hp: Math.round(e.hp * 1.3) }) },
];

export function mutated(enemy: EnemyDef, mutationId: string): EnemyDef {
  const mutation = MUTATIONS.find((m) => m.id === mutationId);
  if (!mutation) return enemy;
  return { ...mutation.apply(enemy), id: `${enemy.id}:${mutationId}`, name: `${mutation.prefix}${enemy.name}`, blurb: `${mutation.note}${enemy.blurb}` };
}

export function enemyById(id: string): EnemyDef | undefined {
  const [base, mutation] = id.split(':');
  const enemy = ENEMIES.find((e) => e.id === base);
  return enemy && mutation ? mutated(enemy, mutation) : enemy;
}

/** Applies the difficulty level to an enemy just before a fight. */
export function atLevel(enemy: EnemyDef, level: number, hpFactor = 1): EnemyDef {
  const damage = level >= 2 ? 1.1 : 1;
  const hp = (level >= 1 ? 1.15 : 1) * hpFactor;
  const turns = (list: EnemyAction[][]) => list.map((turn) => turn.map((a) => scaleAction(a, damage)));
  return {
    ...enemy,
    hp: Math.round(enemy.hp * hp),
    pattern: turns(enemy.pattern),
    enraged: enemy.enraged && turns(enemy.enraged),
    heads: enemy.heads?.map((head) => ({ ...head, hp: Math.round(head.hp * hp), actions: head.actions.map((a) => scaleAction(a, damage)) })),
  };
}

/** What the player reads, with the enemy's strength already added in. */
export function describeAction(action: EnemyAction, strength: number): string {
  const hit = (n: number) => Math.max(0, n + strength);
  switch (action.kind) {
    case 'attack':
      return action.hits && action.hits > 1 ? `攻击 ${hit(action.damage)}×${action.hits}` : `攻击 ${hit(action.damage)}`;
    case 'aim':
      return `瞄准 ${action.count} 颗宝石，每颗 ${hit(action.damage)} 伤害`;
    case 'column':
      return `炮击一整列，每颗 ${hit(action.damage)} 伤害`;
    case 'wall':
      return `砌 ${action.count} 块砖`;
    case 'infect':
      return `感染 ${action.count} 颗宝石`;
    case 'tank':
      return `派出坦克（${hit(action.damage)} 伤害）`;
    case 'buff':
      return `攻击力 +${action.strength}`;
    case 'heal':
      return `回复 ${action.amount} 生命`;
    case 'armor':
      return `长 ${action.amount} 护甲`;
    case 'jam':
      return `塞 ${action.count} 张废牌`;
    case 'drain':
      return `下回合你少 ${action.amount} 能量`;
    case 'plant':
      return `粘 ${action.count} 颗炸弹，${action.fuse} 回合后每颗炸 ${hit(action.damage)}`;
    case 'mirror':
      return `镜像：还你 ${Math.round(action.ratio * 100)}% 伤害`;
    case 'laser':
      return `激光：每颗 ${hit(action.damage)} 伤害`;
    case 'stance':
      return action.mode === 'guard' ? '架盾（伤害减半）' : '露破绽（伤害翻倍）';
    case 'disguise':
      return `让 ${action.count} 颗宝石伪装`;
    case 'rise':
      return '石头从底部长上来';
    case 'decree':
      return '改写规则';
    case 'curse':
      return `感染 ${action.count} 张牌`;
    case 'steal':
      return '偷走一张牌';
    case 'meta':
      return action.effect === 'lie' ? '？？？' : '████';
  }
}
