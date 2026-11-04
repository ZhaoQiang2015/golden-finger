# 金手指

牌组 + 三消打怪的手机游戏原型：消除宝石攒资源，打出卡牌，对付提前亮出意图的敌人。

- 每回合 3 点能量，交换一次花 1 点，打牌花牌上的点数。
- 红 = 攻击，蓝 = 护盾，绿 = 回血，黄 = 返还能量，紫 = 抽牌。
- 一局三章，每章 4 步后是 Boss。每一步可以在普通战斗、精英、商店、事件、休息之间选路。
- 开局选一张决定打法的卡带；赢了战斗得金币、选牌，精英和 Boss 还给配件。
- 消 4 颗以上留下特殊宝石；宝石工坊可以永久改造棋盘（更痛、更多，或移除一种颜色）。
- 成就解锁新卡带、牌、配件和改造；通关开启更高的故障等级；每局随机一条故障规则，每章两个候选 Boss。
- 大多数敌人有专属机制：推砖、激光、弱点格、架势、同色病毒、伪装宝石、定时炸弹、关灯、石墙上涨、镜像、改写规则、三个头、感染手牌；终极错误会假装崩溃、镜像棋盘、让血条撒谎（都不碰真实存档）。
- 首次游戏是手把手的第一回合，赢下第一战再选卡带。路线界面会自动存档，下次可以继续。

旧的追分版本暂时保留：`npm run dev` 后打开 `/classic.html`，代码在 `src/main.ts`、`src/render/renderer.ts`、`src/run`、`src/sim`，确认新方向后可以删除。

## 运行

```bash
npm install
npm run dev      # 终端会显示 Network 地址，手机连同一 Wi-Fi 后打开即可试玩
```

远程登录这台机器时，可以用端口转发在本地浏览器玩：`ssh -L 5173:localhost:5173 <这台机器>`，然后打开 `http://localhost:5173`。

## 检查

```bash
npm test                        # 规则单元测试
npm run balance -- 200 60       # 各种机器人的胜率：200 局快速机器人，60 局规划机器人
npm run balance -- 1 30 --choices # 不拿牌、随机拿牌、按卡带拿牌的胜率对比（较慢）
npm run balance -- 200 0 --cartridges # 每张卡带的胜率
npm run balance -- 200 0 --level=3 # 指定故障等级的胜率
npm run build                   # 生成 dist/golden-finger.html，单个文件即可运行
npm run e2e                     # 需先 npm run dev 和 npm run build：用模拟触屏跑完整流程并截图到 screenshots/
```

`npx playwright install chromium` 只需运行一次，用于浏览器测试。

## 结构

- `src/core`：棋盘规则，不依赖渲染，输出事件序列
- `src/battle`：战斗（`battle.ts`）、卡牌（`cards.ts`）、卡带（`cartridges.ts`）、配件（`relics.ts`）、特殊宝石和棋盘改造（`gems.ts`）、故障规则（`mutators.ts`）、成就和等级（`progress.ts`）、敌人和章节（`enemies.ts`）、事件（`events.ts`）、一局流程（`run.ts`）、机器人（`bots.ts`）、画面（`view.ts`）
- `src/battleMain.ts`、`src/battle/screens.ts`：页面流程、手牌、地图、商店和事件界面
- `src/render`、`src/audio`：贴图、动画工具、音效和音乐

加 `?seed=123` 可以复现同一局。

## 版权注意

只致敬玩法，不使用任何原作的角色、名称、音乐或美术。对外使用名称前需做商标确认。
