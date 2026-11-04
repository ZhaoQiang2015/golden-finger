/** A run's one cartridge: a permanent rule change that decides what kind of deck is worth building. */
export interface BattleCartridge {
  id: string;
  /** Picks the art from the shared cartridge textures. */
  art: string;
  name: string;
  /** The way to win in a few words: the promise that makes a player want this run. */
  pitch: string;
  text: string;
  /** The opening deck, by card id. */
  starter: readonly string[];
  /** The cards in `starter` worth naming on the pick screen. */
  signature: readonly string[];
  /** New gems are drawn from this list, which is what makes the board look different at once. */
  colors?: readonly number[];
  /** Card ids this build wants. One is always offered, and it gets marked on the reward screen. */
  likes: readonly string[];
  redBonus?: number;
  alwaysWrap?: boolean;
  cardGemFactor?: number;
  chainFactor?: number;
  extraDraw?: number;
  extraEnergy?: number;
  hpLossPerTurn?: number;
  /** Shield left after the enemy acts turns into damage. */
  shieldCounter?: boolean;
  /** Gems turned special at the start of each turn. */
  specialsPerTurn?: number;
}

export const CARTRIDGES: readonly BattleCartridge[] = [
  {
    id: 'red',
    art: 'power',
    name: '红色狂热',
    pitch: '满屏红宝石，全力猛攻',
    text: '红宝石出现得更多，每颗多 1 点伤害。',
    colors: [0, 0, 1, 2, 3, 4],
    starter: ['punch', 'punch', 'guard', 'guard', 'guard', 'power', 'redtide', 'paint'],
    signature: ['火力', '红潮', '油漆'],
    likes: ['power', 'redtide', 'paint', 'twin', 'snowball'],
    redBonus: 1,
    
  },
  {
    id: 'blast',
    art: 'bomb',
    name: '爆破专家',
    pitch: '少交换，多扔炸弹',
    text: '用卡牌炸掉宝石时，效果变成 3 倍（平时 1.5 倍）。',
    starter: ['bomb', 'bomb', 'bomb', 'guard', 'guard', 'guard', 'chomp', 'punch'],
    signature: ['炸弹 ×3', '贪吃'],
    likes: ['bomb', 'bigbomb', 'chomp', 'line', 'spread', 'ball', 'makebomb', 'fuse'],
    cardGemFactor: 3,
  },
  {
    id: 'counter',
    art: 'guard',
    name: '铁壁反击',
    pitch: '堆高护盾，让敌人自己撞死',
    text: '蓝宝石出现得更多。敌人行动后，剩余护盾全部变成对它的伤害。',
    colors: [0, 1, 1, 2, 3, 4],
    starter: ['guard', 'guard', 'guard', 'wall', 'guardup', 'bash', 'punch', 'paint'],
    signature: ['铁壁', '蓝色加固', '盾击'],
    likes: ['wall', 'guardup', 'bluetide', 'bash', 'fortify', 'shieldblast'],
    shieldCounter: true,
  },
  {
    id: 'chain',
    art: 'twin',
    name: '连锁大师',
    pitch: '只剩四色，一碰就连锁',
    text: '没有绿宝石，掉落更容易连锁。但几乎没法回血。',
    colors: [0, 1, 3, 4],
    starter: ['punch', 'punch', 'guard', 'guard', 'guard', 'paint', 'paint', 'ball'],
    signature: ['油漆 ×2', '弹球'],
    likes: ['paint', 'pipe', 'ball', 'redtide', 'chainpower', 'makeline'],
    
  },
  {
    id: 'pipe',
    art: 'pipe',
    name: '无限水管',
    pitch: '棋盘没有边界，手牌更多',
    text: '棋盘永远左右相通，能隔着边界交换和消除。每回合多抽 1 张牌。',
    starter: ['punch', 'punch', 'guard', 'guard', 'guard', 'paint', 'twin', 'chomp'],
    signature: ['双打', '贪吃'],
    likes: ['paint', 'chomp', 'twin', 'turbo', 'makeline'],
    alwaysWrap: true,
    extraDraw: 1,
  },
  {
    id: 'artisan',
    art: 'makebomb',
    name: '宝石工匠',
    pitch: '满棋盘特殊宝石，一引爆就停不下来',
    text: '每回合开始，随机 2 颗宝石变成直线宝石。',
    starter: ['punch', 'guard', 'guard', 'guard', 'makebomb', 'makeline', 'paint', 'punch'],
    signature: ['造炸弹', '造直线'],
    likes: ['makebomb', 'makeline', 'rainbowmaker', 'fuse', 'paint', 'bigbomb'],
    specialsPerTurn: 2,
  },
  {
    id: 'overclock',
    art: 'turbo',
    name: '超频',
    pitch: '每回合多动一次，拼血速胜',
    text: '每回合多 1 点能量、多抽 1 张牌，但每回合开始失去 1 点生命。',
    starter: ['uppercut', 'uppercut', 'guard', 'guard', 'guard', 'bomb', 'paint', 'twin'],
    signature: ['重拳 ×2', '双打'],
    likes: ['uppercut', 'twin', 'power', 'combo', 'charge'],
    extraEnergy: 1,
    extraDraw: 1,
    hpLossPerTurn: 1,
  },
];
