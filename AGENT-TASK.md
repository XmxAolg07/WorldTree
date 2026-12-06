# AGENT-TASK.md · 世界树（WorldTree）交接书（精简版）

> **唯一入口**：读完本文档 → 按第 4 节实现任务 1–13。
> 任务 1–5 = 用户明确要求；6–12 = COC 跑团必需、用户没提但已确认要做；13 = 规则文档沉淀。
> 依据：通读全部源码 + 6 篇 doc（2026-12，HEAD `beta0.0.1`）。行号可作锚点，改动后以实际为准。

---

## 0. 速览

| 项 | 值 |
|---|---|
| 仓库根（= cwd） | `E:\other\各种杂七杂八的\jiuguan` |
| Node / pnpm | v24.14.0 / 12.26.0（已装） |
| 依赖 / 构建 | 已 `pnpm install`（159 包）、已 `pnpm build` |
| 服务 | 可能正在 `http://127.0.0.1:5174` 跑（`pnpm start`，tsx 无热重载） |
| 管理员 | `admin` / `E84MkVPJn45sySnqwRgp` |
| LLM | Ollama `127.0.0.1:11434`，模型 `qwen2.5:7b-instruct`（已配置：`/v1`、ctx/numCtx 8192、关思考链） |
| 数据源 | `doc/COC7空白卡CY22.3.xlsx`（13 表）、`doc/DnD5e-2024-角色卡-中文.pdf` |
| git | 仅 `AGENT-TASK.md` 与上述两文件未跟踪；源码零改动 |

```powershell
pnpm typecheck                 # 改完必跑（shared/server/web）
pnpm build                     # 前端 vue-tsc + vite
pnpm start                     # 单端口 5174
# 开发模式：pnpm dev:server + pnpm dev:web；但 dev 不代理 /media，图片会裂 → UI 验证一律 build+start
```

---

## 1. 架构（记这几条就够）

**定位**：剧本驱动的 AI 互动阅读/跑团平台。**LLM 只写叙事，规则/状态/随机全在引擎**。三种模式（story/script/coc）共用一套引擎，只差「选项来源 + 规则包」。

**三层单向**：`apps/web → packages/shared ← apps/server`。shared 是纯函数（不许 `fs/fetch/Vue`），随机只能走传入的 `rng`。

**三条铁律**：① shared 纯函数；② 随机必须来自 `rng`（`seed = state.seed + turns*7919`，play.ts:225）；③ 状态不可变（返回新对象，别原地改）。

**内容即文件**：`apps/server/content/`（worlds/characters/worldbooks/scripts/rulepacks/assets）是真源，启动扫描进 SQLite 的 `c_*` 表当读模型；网页保存=写回文件再重扫。

| 位置 | 管什么 |
|---|---|
| `apps/server/src/services/play.ts` | `runTurn` 回合编排（185 起，1055 行，最大） |
| `apps/server/src/engine/resolver.ts` | 单回合纯逻辑：意图/状态/节点/事件/检定（`runCheck` 328-389） |
| `apps/server/src/llm/prompt.ts` | 提示词编排/预算裁剪/世界书注入 |
| `apps/server/src/routes.ts` | ~90 端点；`/api/chat` 在 1155 |
| `apps/server/src/content/` | store.ts（文件↔库）、rulepack-plugins.ts（插件加载） |
| `packages/shared/src/dice.ts` | 掷骰/分档/幸运改判（200-218） |
| `packages/shared/src/resolution.ts` | 4 类判定策略 + 策略注册表 |
| `packages/shared/src/coc-checks.ts` | 理智/对抗/战斗/伤害/成长 |
| `packages/shared/src/sheet.ts` | `COC_SHEET_SCHEMA`（38-127）+ 面板读写/迁移 |
| `packages/shared/src/rulepacks.ts` | 内置 4 包（21-50 是 coc7） |
| `apps/web/src/views/PlayView.vue` | 阅读器；`CharacterEditView.vue` 车卡；`CodexView.vue` 百科 |
| `apps/web/src/components/` | `MessageBubble`（检定卡 131-147）、`SheetPanel`（面板）、`PlaySidePanel` |

**一回合**（`POST /api/chat` → `runTurn`）：加锁 → 载上下文 → 落 user 消息 → `start` → 种子 → 节点推进 → 意图 → 事件(4 批) → 世界书 → **检定** → 提示词 → 模型流式 → 兜底 → 解析 meta → 合并状态 → 结局 → 落库（messages + `message_states` 全量快照）→ `choices/state/done`。

---

## 2. 领域模型（改代码必读）

```ts
SessionState { vars; flags; scene?; nodeId?; events{turns,...}; rulePackId?; seed?;
  sheet?: CocSheet; legacy?; party?; combat?; lore?; skillsUsed?; plotDrift?; ending? }
CheckResult { skill; target; difficulty; bonus; candidates[]; roll; outcome; success; label;
  luckSpent?; pushed?; detail? }          // 任务2/5 会加字段
CocSheet { attributes: Record<string,number>; skills: {name,value,category?,occupation?}[];
  hp/hpMax/mp/mpMax/san/sanMax/luck?/luckMax?; resources?; rulePackId?;
  conditions[]; items[]; backstory? ideology? significantPeople? meaningfulPlaces?
  treasuredPossessions? traits? injuries? phobias? }   // 任务3 加职业/点数
RulePack { id; name; dieFaces; strategy?; strategyParams?; outcomeBands?; criticalValue?;
  fumbleValue?; fumbleRange?; difficulties; bonusPenalty; luckSpend; pushedRolls;
  autoCheck; failForward; sanity; combat; sheetSchema?; instructions?; ... }
SheetSchema { attributes[]; resources[]; skills[]; derived?[]; freeSkills?; skillMax? }
```

**公式语言**（`formula.ts`）：受限求值器，非 eval；支持四则、括号、属性变量、`floor/ceil/round/abs/min/max/sign`、`NdM`。求值失败显示 `—`。

---

## 3. 规则现状与已核实缺陷

**已正确**：成功等级（1/÷5/÷2/≤目标）、大失败区间（技能<50 时 96-100，否则 100）、难度用「等级秩比较」不折减目标值、奖励/惩罚骰、SAN 检定与临时/永久疯狂、重伤阈值、幕间成长基本版、DB 表（到 2d6）。

| # | 缺陷 | 位置 | 任务 |
|---|---|---|---|
| ① | 推骰二次失败未按大失败 | resolver.ts:373-383 | 2 |
| ② | 幸运改判：大失败可洗、按 `target` 而非难度阈值、推骰后还能改判 | dice.ts:200-218 | 2 |
| ③ | 心理学非暗骰，结果直接给玩家 | play.ts:518/535/545、741-752 | 5 |
| ④ | 已结算检定可免费重掷 | PlayView.vue:128-132 + 424-433 | 2 |
| ⑤ | `sum-compare` 从不读 `ctx.target`（D&D 属性无效） | resolution.ts:296-371 | 非本批 |
| ⑥ | COC 面板仅 9 技能；MOV 占位恒 8 | sheet.ts:59-123/126 | 1 |
| ⑦ | 不定性疯狂/精神固化/SAN 上限未实现（`void sanCap`） | coc-checks.ts:99-148 | 6 |
| ⑧ | 昏迷/濒死混淆：每次 HP 归零都直接昏迷 | coc-checks.ts:408 | 8 |
| ⑨ | DB 只到 2d6、无 Build、无年龄补正 | coc-checks.ts:212-220 | 7 |
| ⑩ | 战斗有引擎无前端入口 | useCombat/PlaySidePanel | 非本批 |
| ⑪ | 内容全量重扫无事务 | store.ts:354-439 | 非本批 |
| ⑫ | 鉴权缺口：`/api/chat`、fork、rewind 不校验归属；房间 start/next 可空过 | routes.ts:1155/636/646/897 | **别顺手改** |
| ⑬ | 导出要 Bearer 但前端用 window.open → 401 | CharacterListView.vue:78 等 | 非本批 |
| ⑭ | 成长骰 `1+d10`（应为 1d10） | coc-checks.ts:540-555 | 12 |

---

## 4. 任务 1–13

> 顺序：7 → 1 → 3 → 4 → 6 → 2 → 5 → 8 → 9 → 10 → 11 → 12 → 13。
> 依赖：7 是 3 的前置；2 与 5 有交互（暗骰默认不弹确认）；6 与 8 共用状态标签；9 与 10 共用载具数据；13 最后做。

### 任务 1：COC 车卡补全 + 百科

**目标**：把 xlsx 除「简化卡 骰娘导入 / 成长表（测试） / 更新说明」外的内容接入系统：66 项技能进 `COC_SHEET_SCHEMA`；282 个职业进数据层；技能注释/属性注释/武器/防具载具/资产物价/疯狂表/附表(文字规则)/快速参考 进百科（只读）。

**改哪里**：`packages/shared/src/sheet.ts`（技能表）、新建 `packages/shared/src/coc-data.ts`、`CodexView.vue`、`CharacterEditView.vue`；数据用一次性生成脚本 `tools/gen-coc-data.py`（Python 已装 openpyxl）产出静态 TS，**不要运行时解析 xlsx**。

**要点**：技能基础值见附录 A；子技能展开为 `技艺:表演` 这类键，不要用 ①②③；职业字段见附录 C（信用范围、职业属性公式、「任选 N 项」「两项社交技能」要解析成 choices）；`attrFormula` 里的「或」是玩家二选一，不要自动取 max；无法归一化的保留原文 + null +「请与 KP 商议」。

**验收**：`/api/rulepacks` 的 coc7 技能 ≥60；百科能看到 66 技能/282 职业/武器/防具/疯狂表；随机卡抽样 10 项基础值正确；老存档不报错。

### 任务 2：失败后暂停，确认孤注一掷 / 幸运改判

**目标**：检定失败时不生成叙事，弹三选一（推骰 / 幸运改判 / 接受失败）；两个选项由规则包开关控制，不启用不弹。

**改哪里**：`play.ts`（runTurn 切两阶段）、`resolver.ts`（runCheck 语义）、`dice.ts`（幸运）、`types.ts`（RulePack + StreamEvent）、`routes.ts`（新端点）、`PlayView.vue`（替换旧 pendingCheck 条）。

**要点**：
- 两阶段：A 阶段跑到检定失败 → 写 `state.pendingCheck`（含 check/seed/turn/nodeId/firedEvents/loreHits/checks/rolls/checkBlocked 等恢复上下文）→ 落库 → `yield {type:'checkPrompt',...}` → return；B 阶段 `POST /api/sessions/:id/check-decision` 应用选择后**从断点继续**，不要重跑前半段。
- 规则包开关：`checkPrompt?: { onFail:'auto'|'pause'; push?; luck?; allowPushCombat?; allowPushSanity? }`，默认 `auto`=旧行为。
- 推骰：仅失败且未推过/未花幸运；重掷失败 → **outcome='fumble'**。
- 幸运：仅失败；**大失败与推骰后不可改判**；点数 = `roll - difficultyTarget(target, difficulty)`；不足则置灰。
- 战斗/理智不能推骰。删掉旧「免费重掷」条（缺陷④）。
- 锁：A 阶段 finally 释放，B 阶段重新加锁。

**验收**：失败后无叙事、出现三选一；改判扣幸运；推骰二次失败显示大失败；刷新后按钮仍在；关开关后行为不变；同 seed 重演一致。

### 任务 3：点数制车卡（职业点 / 兴趣点 / 软上限）

**目标**：技能从「填数字」改为「按职业分配点数」。

**要点**：
- 职业点 = 职业属性公式（学生 `EDU×4`、演员 `EDU×2+APP×2`）；**兴趣点 = INT×2（官方，勿用早期 ×0.8 示例）**。
- 允许混点/超支：可用 360 用了 380 → 记 `-20`，不拦截；软上限本职 80 / 兴趣 60 只提示；克苏鲁神话允许点。
- 数据结构：`CocSheet.occupationId/occupationName/creditRating/points{occupation,interest,occupationSpent,interestSpent}`；`skills[].occupation/paidWith/visibility`。
- 纯函数放 `sheet.ts`：`occupationPoints/interestPoints(int)/skillSpendSummary`（返回负数与 warnings，不抛错）。
- UI：车卡向导（选职业 → 属性(任务4) → 技能分配 → 背景 8 项 → 保存）；计数器与超支红字。

**验收**：选学生（序号 106）→ 信用 5-10、职业点 EDU×4、兴趣点 INT×2、本职技能正确；超支显示 -20 可保存；点到 85 只提示；神话可点；换职业点数重算不丢已加点。

### 任务 4：属性触顶（90 追加 1d10）

**目标**：掷出 90 → 追加 1d10，封顶 99；掷出 10 溢出 1 点随机给其他属性（不超 99）。

**改哪里**：`sheet.ts` 的 `createSheetFromSchema/rollAttributes`；规则包加 `attributeOverflow?: { trigger:90; die:10; cap:99; spillToOthers:true }`（默认关，coc7 开）。

**验收**：固定 rng：90+10 → 99 + 另一项 +1；90+9 → 99；全满时溢出丢弃不报错；可复现。

### 任务 5：暗骰改造（可见但遮罩）

**目标**：暗骰显示「KP 掷了 N 次骰」占位；点「查看」二次确认后显示数值；技能可声明明/暗骰；已有技能除**心理学固定暗骰**外全为明骰。

**要点**：`CheckResult.hidden`；`RulePack.secretSkills`（默认 `['心理学']`）；`sheetSchema.skills[].visibility`；`meta.checks` 保留完整值 + hidden，**前端遮罩**（解锁状态存 localStorage，别污染 meta）；暗骰默认不弹推骰/改判（开关 `promptSecret`）；技能编辑处加明/暗选择。

**验收**：心理学显示占位 → 二次确认 → 显示数值 → 刷新仍显示；新增暗骰技能同样遮罩；其它技能明骰；引擎判定不受影响。

### 任务 6：理智与疯狂体系

**目标**：补不定性疯狂（一天累计损失 ≥ 当前 SAN 1/5）、恐惧症/躁狂症结构化、精神固化、SAN 上限 = 99−神话、精神分析治疗。

**改哪里**：`coc-checks.ts:99-148`、`types.ts`（`SanityState`）、`play.ts`（注入提示词）、`CharacterEditView`。

**要点**：`state.sanity{todayLoss,dayKey,indefinite?,bouts[],phobias[],manias[]}`（放 state，别放 sheet）；「一天」用 turns/场景定义，禁用 Date.now；疯狂发作从 `COC_MADNESS` 抽；`mythosArmor` 开关：SAN<神话时损失减半；`sanMax=99−mythos` 并在神话加点/建卡/继承时 clamp。

**验收**：SAN 60 日损 12 触发、11 不触发；神话 5 → sanMax 94；精神固化损失减半；提示词含恐惧/躁狂。

### 任务 7：派生值（年龄 / DB·Build / MOV）

**目标**：年龄补正表、完整 DB/Build（含 205+/285+/365+）、MOV 真公式。

**要点**：新建 `coc-derived.ts`：`ageAdjustments/applyAgeToSheet/damageBonusOf/moveRate`；`CocSheet.age?`；年龄 40s−5/50s−10/60s−15/70s−20/80s−25（STR/CON/DEX/APP），EDU +5×档；MOV = DEX<SIZ 7 / =8 / >9，再减年龄（40s−1…80s−5）与护甲；属性 clamp 1..99；建卡时应用一次。

**验收**：表驱动全边界（64/65、124/125、204/205、284/285、364/365）；45 岁属性/EDU 正确；MOV 三种情况与年龄减值正确。

### 任务 8：伤害与生死

**目标**：修正昏迷/濒死，补齐急救/医学/自然恢复/环境伤害。

**规则顺序**：单次伤害 ≥ ceil(HPmax/2) → 重伤；重伤且 HP>0 → CON 失败昏迷；HP=0 未重伤 → 昏迷；HP=0 且重伤 → 濒死，每轮 CON 失败死亡；急救稳定、医学 +1D3；未重伤每天 +1HP，重伤每周 CON 成功 +1D3。

**改哪里**：`coc-checks.ts:390+`（`applyDamage` 重写成显式顺序）、`combat.ts`、`state.wounds`。

**验收**：HP10 受 5 重伤；HP3 受 4 → 濒死；无重伤 HP0 只昏迷（修 bug）；固定 rng 全链可复现。

### 任务 9：装备与资产

**目标**：武器全表（339 行，含贯穿/故障值/装弹/每轮/时代/价格）、护甲减伤与部位、载具、信用评级→资产物价。

**要点**：数据进 `coc-data.ts`；角色卡 `weapons?/armor?/cash?`；`resolveAttack` 接故障判定（`rng`）、护甲减伤、贯穿；`creditToAssets(credit, era)`；提示词只注入当前携带 1–3 件。

**验收**：步枪 2D6+DB/故障 100；老左轮故障 95（掷 96 卡壳）；护甲减伤不为负；信用 30 按 1920s 表出资产；百科抽样 10 条一致。

### 任务 10：对抗与追逐

**目标**：把已有但零调用的 `resolveOpposed`（coc-checks.ts:154+）接进剧本/自由输入；追逐先用「一次对抗 + 叙事」。

**要点**：DSL 加 `{opposed=潜行:侦查}`；双方都走 `performCheck` + 同一 rng；等级比较、平手比技能值；战斗的格斗 vs 闪避复用；NPC 侧暗骰留开关。

**验收**：剧本写 opposed → 两张检定卡 + 正确胜负；平手按技能值；战斗回归正常。

### 任务 11：法术与神话

**目标**：法术数据、施法扣 MP/SAN（复用任务 6 疯狂链）、只注入已学法术。

**要点**：`Spell{id,name,mythos,cost{mp,san},castTime,range,duration,description}`；`CocSheet.spells?: string[]`；`castSpell(state,spell,rng)`；神话不足拒绝；百科法术一览。

**验收**：施法扣值并可能触发疯狂；神话不足拒绝；提示词只含已学；同 seed 可复现。

### 任务 12：调查节奏 / 成长 / 幸运恢复

**目标**：修正成长骰、加游戏内时钟、幸运恢复开关。

**要点**：`improvementCheck` 的 `gained` 改 `rollDie(10,rng)`；`state.clock`（小时，禁用真实时间）；`RulePack.luckRecover?: {perChapter?}`（默认不恢复）。

**验收**：技能 50 掷 87 → +1D10（1–10）；时钟进提示词；开关生效。

### 任务 13：文档沉淀

写 `doc/07-COC规则补全.md`：每条规则「摘要 → 当前实现(file:line/开关) → 还差什么」；覆盖 6–12；附年龄/DB/疯狂表（引用 `coc-data.ts`）；更新 `doc/README.md` 索引；标 P0/P1/P2 与已实现状态。

---

## 5. 红线

1. 不改 `doc/` 两张参考卡（只读）。
2. 不顺手修鉴权缺口（缺陷⑫），除非任务明确要求。
3. 不重写引擎：`runTurn` 只做切分+延续，`resolver.ts` 保持纯逻辑。
4. 不加运行时依赖（xlsx 用生成脚本）。
5. 不破坏可复现：随机只走 `rng`，新字段可 JSON 序列化。
6. 不往 `message_states` 塞半成品（暂停态用 `state.pendingCheck`）。
7. 不改 `pnpm-lock.yaml`。
8. 不删 `content/` 示例内容。
9. 不为 66 个技能手写文案，用注释表 `note`。
10. 改完必须 `pnpm typecheck`；改前端必须 `pnpm build` + 5174 实测。

---

## 6. 交付与自检

**交付**：① 分任务源码改动（注释写取舍）；② 测试 `tools/check-{coc-sheet,checkprompt,overflow,secret,derived,wounds,sanity}.mjs`（纯逻辑用 `npx tsx`，固定 rng）；③ `doc/07`；④ 改动说明。

**自检**：typecheck / build / 起服务 health 无错 / 百科 66 技能 282 职业 / 车卡点数与超支 / 失败暂停三选一 / 幸运扣点 / 二次失败=大失败 / 关开关不弹 / 心理学遮罩+二次确认 / 45 岁补正 / SAN 1/5 触发 / 神话压上限 / 濒死链 / 故障卡壳 / 对抗两张卡 / 成长 1D10 / 同 seed 重演一致 / 旧世界线无回归。

---

## 附录 A：66 项技能基础值

`会计5 人类学1 估价5 考古学1 技艺①5 技艺②5 技艺③5 取悦15 攀爬20 计算机使用5 信用评级0 克苏鲁神话0 乔装5 闪避DEX/2 汽车驾驶20 电气维修10 电子学1 话术5 格斗(斗殴)25 格斗①0 格斗②0 格斗③0 射击(手枪)20 射击①0 射击②0 射击③0 急救30 历史5 恐吓15 跳跃20 外语①1 外语②1 外语③1 母语EDU 法律5 图书馆使用20 聆听20 锁匠1 机械维修10 医学1 博物学10 导航10 神秘学5 操作重型机械1 说服10 驾驶:1 精神分析1 心理学10 骑术5 科学①1 科学②1 科学③1 妙手10 侦查25 潜行20 生存:10 游泳20 投掷20 追踪10 驯兽5 潜水1 爆破1 读唇1 催眠1 炮术1 学识:1 自定义技能0`

困难 = `floor(base/2)`，极难 = `floor(base/5)`；心理学固定暗骰，其余明骰。

## 附录 B：13 个工作表

| 表 | 处理 |
|---|---|
| 人物卡(181×87) | ✅ 技能表 + 快速参考 |
| 简化卡 骰娘导入(124×41) | ❌ 排除 |
| 职业列表(284×172) | ✅ 282 职业 |
| 成长表（测试）(100×104) | ❌ 排除 |
| 本职技能(76×256)、附表(491×74) | ✅ 校验/文字规则 |
| 技能注释(154×56)、属性注释(192×73) | ✅ 百科 |
| 资产及物价参考(235×29) | ✅ 百科 |
| 武器列表 战斗(339×37) | ✅ 百科+装备 |
| 防具表 载具表(355×16383) | ✅ 百科+装备 |
| 疯狂表(145×8) | ✅ 百科+任务6 |
| 更新说明(551×50) | ❌ 排除 |

## 附录 C：职业数据结构

表头：`序号 | 职业 | 信用评级 | 职业属性 | 技能点 | 本职技能 | 推荐关系人 | 职业介绍`

```
106 | 学生、实习生 | 5-10 | 教育×4 | 语言（母语或外语），图书馆，聆听，三个学习的专业，任意两项其他个人或时代特长
3   | 会计师 | 30-70 | 教育×4 | 会计，法律，图书馆，聆听，说服，侦查，任意其他两项个人或时代特长
4   | 杂技演员 | 9-20 | 教育×2＋敏捷×2 | 攀爬，闪避，跳跃，投掷，侦查，游泳，任意两项其他个人或时代特长
```

```ts
interface CocOccupation { index; name; creditMin; creditMax; attrFormula; attrFormulaText;
  skills: string[]; skillChoices?; socialChoices?; relations?; description? }
```

**规则优先级**：本任务书里用户明确指定的特殊规则（可超支、可混点、心理学固定暗骰、属性 90 触顶）优先；其余照官方（兴趣点 = INT×2）；规则歧义以 xlsx 卡的「快速参考规则/理智参考规则」为准。
