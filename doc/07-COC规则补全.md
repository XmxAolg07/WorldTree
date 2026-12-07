# 07 · COC 规则补全（任务 1–12 实现说明）

> 本文记录「每条规则现在由谁实现、有什么开关、还差什么」。
> 代码位置以 2026-12 的实现为准；行号会随改动漂移，函数名是稳定锚点。
> 数据表（技能 / 职业 / 武器 / 疯狂表）全部来自 `packages/shared/src/coc-data.ts`，
> 由 `tools/gen-coc-data.py` 从 `doc/COC7空白卡CY22.3.xlsx` 一次性生成。

**优先级**：P0 = 影响能否跑团；P1 = 明显偏离官方、玩家能感知；P2 = 可选/细节。

## 总览

| # | 规则 | 优先级 | 状态 | 主要实现 |
|---|---|---|---|---|
| 1 | 车卡数据补全 + 百科 | P0 | ✅ | `coc-data.ts`、`sheet.ts`、`CodexView.vue`、`gen-coc-data.py` |
| 2 | 失败暂停：孤注一掷 / 幸运改判 | P0 | ✅ | `play.ts`、`resolver.ts`、`dice.ts`、`PlayView.vue` |
| 3 | 点数制车卡（职业点 / 兴趣点） | P0 | ✅ | `sheet.ts`、`CharacterEditView.vue` |
| 4 | 属性触顶（90 追加 1d10） | P1 | ✅ | `sheet.ts`、`rulepacks.ts` |
| 5 | 暗骰（可见但遮罩） | P0 | ✅ | `resolver.ts`、`MessageBubble.vue`、`CharacterEditView.vue` |
| 6 | 理智与疯狂体系 | P0 | ✅ | `coc-checks.ts`、`play.ts`、`prompt.ts` |
| 7 | 派生值（年龄 / DB·Build / MOV） | P0 | ✅ | `coc-derived.ts`、`sheet.ts` |
| 8 | 伤害与生死 | P0 | ✅ | `coc-checks.ts`、`combat.ts`、`resolver.ts` |
| 9 | 装备与资产 | P1 | ✅ | `coc-derived.ts`、`coc-checks.ts`、`prompt.ts` |
| 10 | 对抗与追逐 | P1 | ✅ | `script-dsl.ts`、`play.ts`、`coc-checks.ts` |
| 11 | 法术与神话 | P1 | ✅ | `coc-spells.ts`、`prompt.ts`、`CodexView.vue` |
| 12 | 调查节奏 / 成长 / 幸运恢复 | P1 | ✅ | `coc-checks.ts`、`resolver.ts`、`prompt.ts` |

**数据口径**：原表「职业列表」实际有 **229** 个可选职业（序号 2–230；任务书写的 282 与表格不符）；
技能 **66** 项；武器 **151** 条、防具 **81** 条、载具 **85** 条。生成脚本会在统计里打印这些数字。

---

## 1 · 车卡数据 + 百科（P0）

**摘要**：把 xlsx 里除「简化卡 / 成长表 / 更新说明」外的内容接进系统。

**当前实现**
- `packages/shared/src/coc-data.ts`（生成物）：66 项技能（含注释、孤注一掷示例）、229 个职业、
  151 件武器、81 件防具、85 种载具、资产物价表、疯狂表（即时/总结各 10 条 + 恐惧症/狂躁症各 100 条）、
  属性注释、快速参考、可选规则、毒剂表、经历包。
- `sheet.ts` 的 `COC_SHEET_SCHEMA.skills` 由 `COC_SKILLS` 映射而来；职业/装备数据不进
  `/api/rulepacks`，而是走独立端点 `GET /api/coc-data`（数据量大，只有百科需要）。
- `CodexView.vue` 的「COC 资料库」分区：职业 / 武器 / 防具 / 载具 / 资产物价 / 疯狂表 / 属性注释 / 法术 / 附录。
- 子技能按 `技艺:表演`、`格斗:斗殴`、`射击:手枪` 这类键展开，不使用 ①②③。
- 职业属性里的「或」（如「力量或敏捷×2」）解析成 `attrChoices`，由玩家二选一，**不自动取 max**。

**还差什么**：职业技能里少数条目（如「三个学习的专业」）只能表达为「任选 N 项」，具体选哪几项要 KP 裁决。

## 2 · 失败暂停：三选一（P0）

**摘要**：检定失败时不生成叙事，先让玩家选「孤注一掷 / 幸运改判 / 接受失败」。

**当前实现**
- 开关：`RulePack.checkPrompt = { onFail: 'auto' | 'pause', push, luck, allowPushCombat, allowPushSanity, promptSecret }`，
  默认 `auto`（旧行为）。coc7 默认 `pause`。
- A 阶段：`play.ts` 在检定结束处（`const checkCfg = pack.checkPrompt`）把上下文写进
  `state.pendingCheck`（检定、checks、rolls、事件、世界书、节点、rng 已消耗次数……）→ 落库 → `yield {type:'checkPrompt'}` → return。
- B 阶段：`POST /api/sessions/:id/check-decision`（`routes.ts`）→ `resumeTurn()` 应用选择 →
  `runTurn({ resume: true })` 从「事件之后」继续，**不重跑前半段**，并用 `seed + rngCalls` 精确接续随机序列。
- 推骰：仅失败且未推过/未花幸运；重掷再次失败 → `outcome='fumble'`。
- 幸运：仅失败；大失败与推骰后不可改判；点数 = `roll − difficultyTarget(target, difficulty)`。
- 战斗 / 理智默认不能推骰（开关 `allowPushCombat` / `allowPushSanity`）。
- 旧「已结算检定可免费重掷」条已从 `PlayView.vue` 删除，替换为三选一条。

**还差什么**：B 阶段与 A 阶段共用同一段尾流程（`runTurn` 续跑），端到端只做了逻辑测试；
真实模型流式下建议再跑一次 `tools/check` + 手工三选一验收。

## 3 · 点数制车卡（P0）

**摘要**：技能从「填数字」改为「按职业分配点数」，允许混点/超支，软上限只提示。

**当前实现**
- `sheet.ts`：`occupationPoints()`（职业属性公式，如学生 `EDU*4`）、`interestPoints()`（**INT×2**，
  不是早期示例的 ×0.8）、`skillSpendSummary()`（返回剩余点数与 warnings，超支记负数、不抛错）。
- 数据结构：`CocSheet.occupationId / occupationName / creditRating / occupationAttrFormula / points`；
  `CocSkill.occupation / paidWith / visibility`。
- UI：`CharacterEditView.vue`「职业与点数」区块：选职业 → 自动加入本职技能并标记点数池 →
  职业点/兴趣点计数器（超支红字）→ 技能行勾选本职、选择职业/兴趣/自由、显示基础值。
- 软上限：本职 80 / 兴趣 60，只 warning；克苏鲁神话允许点；换职业保留已加点并按新公式重算预算。

**还差什么**：任务书设想的「车卡向导分步页」目前做成了同一页里的分区（功能等价），没有拆成多步向导。

## 4 · 属性触顶（P1）

**摘要**：掷出 90 → 追加 1d10，封顶 99；掷出 10 多出的点数随机给其他属性。

**当前实现**
- `sheet.ts`：`applyAttributeOverflow()` / `rollAttributes(schema, rng, overflow)`。
- 规则包开关：`RulePack.attributeOverflow = { trigger: 90, die: 10, cap: 99, spillToOthers: true }`，coc7 开启，其它包默认关闭。
- 溢出只在未满属性间分配；全满时丢弃，不报错；随机只走 `rng`，同 seed 可复现。

**还差什么**：无。

## 5 · 暗骰（P0）

**摘要**：暗骰显示「KP 掷了 N 次骰」占位，二次确认后显示数值。

**当前实现**
- `CheckResult.hidden`：`resolver.runCheck()` 按「技能自身 `visibility` → 否则 `RulePack.secretSkills`」决定；
  coc7 默认 `secretSkills: ['心理学']`。
- `MessageBubble.vue`：暗骰卡片只显示技能名与掷骰次数；点「查看」→ `askConfirm` 二次确认 →
  写 `localStorage['wt.secret.<messageId>']` 解锁，刷新后仍然显示。
- 完整数值保留在 `meta.checks` 里，前端遮罩，不污染 meta。
- 技能编辑页每行可选「默认 / 明骰 / 暗骰」（写 `skills[].visibility`）。
- 暗骰失败默认不弹三选一（`checkPrompt.promptSecret` 默认 false）。

**还差什么**：无。

## 6 · 理智与疯狂（P0）

**摘要**：不定性疯狂、结构化恐惧症/躁狂症、精神固化、SAN 上限、精神分析治疗。

**当前实现**
- `coc-checks.ts sanCheck()`：
  - 单次损失 ≥5 → 临时疯狂（INT 检定成功才发作），发作从 `COC_MADNESS.immediate` 抽；
  - 一天累计损失 ≥ 当前 SAN 的 1/5 → **不定性疯狂**（`indefiniteInsane`），并从总结症状表抽一条；
  - 恐惧/躁狂发作时从 100 条症状表抽一条写入 `sanity.phobias / manias`；
  - 精神固化（`RulePack.mythosArmor`，coc7 开）：SAN < 神话时损失减半；
  - SAN 上限 = 99 − 神话（`sanMax` 一并返回）。
- `state.sanity = { todayLoss, dayKey, indefinite?, bouts[], phobias[], manias[] }`（存在 state，不写 sheet）；
  「一天」= 24 回合（`sanityDayKey()`），**不读真实时间**。
- `sheet.ts capSanMax()`：建卡 / 迁移 / 老存档 normalize 时把 `sanMax` 夹到 99−神话。
- 提示词：`prompt.ts` 的「心理状态」段注入不定性疯狂、恐惧症、躁狂症、近期发作。
- `psychoanalysisTherapy()`：私人治疗 1D100 ≤95（或 ≤精神分析技能）→ +1D3 SAN，意志成功脱离不定性；
  收容机构 ≤50 → +3 SAN。

**还差什么**：没有把「每月治疗」接成 UI 按钮（纯函数已就绪，KP 可在幕间手动结算并改面板）。

## 7 · 派生值（P0）

**摘要**：年龄补正、完整 DB/Build、MOV 真公式。

**当前实现**
- `coc-derived.ts`：`AGE_ADJUSTMENTS / ageAdjustments() / applyAgeToSheet()`；
  `DAMAGE_BONUS_TABLE / damageBonusOf() / buildOf()`；`moveRate()`。
- `CocSheet.age` 记录年龄；建卡时 `createSheetFromSchema(..., { age })` 在算资源上限**之前**套用补正。
- `COC_SHEET_SCHEMA.derived` 用 `kind: 'move' | 'damageBonus' | 'build'` 走表驱动（公式语言表达不了查表）。

**还差什么**：无。

## 8 · 伤害与生死（P0）

**摘要**：修正昏迷/濒死混淆，补齐急救/医学/自然恢复/环境伤害。

**当前实现**（`coc-checks.ts`，显式顺序）
1. 单次伤害 ≥ `ceil(HPmax/2)` → 重伤；
2. 重伤且 HP>0 → CON 失败则昏迷；
3. HP=0 且未重伤 → **只昏迷**；
4. HP=0 且重伤 → 濒死（`dyingCheck()` 每轮 CON 失败死亡）。
- `useFirstAid()`：成功稳定濒死并 +1 HP；`useMedicine()`：成功 +1D3；
  `naturalRecovery()`：未重伤每天 +1，重伤每周 CON 成功 +1D3；
  `rollEnvironmentDamage()`：坠落（草地 1D6/10 英尺、混凝土 1D10）、火焰、溺水、电击。
- `state.wounds`：`resolver.applyScriptEffect()` 在 `hpDelta < 0` 时按同一顺序写重伤/昏迷/濒死标签。

**还差什么**：无。

## 9 · 装备与资产（P1）

**摘要**：武器全表、护甲减伤与部位、载具、信用评级 → 资产。

**当前实现**
- 数据：`coc-data.ts` 151 武器 / 81 防具 / 85 载具；字段含贯穿、故障值、装弹、每轮、时代、价格。
- `coc-derived.ts`：`findWeapon / findArmor / weaponProfile / armorValue / creditToAssets / evalAssetAmount`。
- `resolveAttack()`：故障判定（1D100 ≥ 故障值 → 卡壳、不命中）、护甲减伤（不为负）、贯穿（极难/大成功
  时伤害最大化并追加一次）、HP 归零区分濒死/昏迷。
- 角色卡 `weapons? / armor? / cash?`；提示词只注入当前携带的前 1–3 件武器/护甲与已学法术。

**还差什么**：护甲「覆盖部位」目前只做展示，未参与命中部位判定（COC 默认全身命中，KP 可口头裁定）。

## 10 · 对抗与追逐（P1）

**摘要**：把 `opposedCheck` 接进剧本；追逐先用「一次对抗 + 叙事」。

**当前实现**
- 剧本 DSL：`- [潜行过去] -> 门厅 {opposed=潜行:侦查}`（`script-dsl.ts`），可序列化往返。
- `play.ts`：选项带 `opposed` 时双方各走一次 `performCheck`（同一 `rng`），产出两张检定卡；
  等级高者胜，同级比技能值，仍相同为平手；失败方影响 `checkBlocked`。
- NPC 没有面板时用规则包 `difficultyPresets.regular`（默认 50）作为对手技能值。
- 战斗的「格斗 vs 闪避」仍走 `resolveAttack`，不受影响。

**还差什么**：追逐还没有多轮/距离系统，只有「一次对抗决定结果」。

## 11 · 法术与神话（P1）

**摘要**：法术数据、施法扣 MP/SAN、只注入已学法术。

**当前实现**
- `coc-spells.ts`：`Spell { id, name, mythos, cost{mp,san}, castTime, range, duration, description }`，
  内置 11 个常用法术；`getSpell / learnedSpells / castSpell`。
- `castSpell()`：神话不足 / MP 不足直接拒绝且不扣值；成功扣 MP 与 SAN，SAN 损失复用任务 6 的
  当日累计/发作逻辑，写回 `state.sanity` 与 `sheet.san/sanMax`。
- `CocSheet.spells?: string[]`；提示词只列已学法术；百科新增「法术」页。

**还差什么**：没有施法 UI 按钮与单独 API 端点（纯函数已就绪，可由剧本效果或 KP 调用）。

## 12 · 调查节奏 / 成长 / 幸运恢复（P1）

**摘要**：修正成长骰、游戏内时钟、幸运恢复开关。

**当前实现**
- `improvementCheck()`：`gained = rollDie(10, rng)`（旧实现是 `1 + d10`，已修）。
- `state.clock`：`resolver.endTurn()` 每回合 +1 小时；提示词显示「第 X 天 HH:00」；不读真实时间。
- `RulePack.luckRecover?: { perChapter? }`：默认不恢复；`play.ts` 在场景（章节）切换时调用
  `recoverLuckOnChapter()`，按上限夹取。

**还差什么**：`clock` 目前只按回合推进；若要「调查行动消耗不同时间」，需要剧本/事件额外声明。

---

## 附录 A：年龄补正表（`coc-derived.ts`）

| 年龄 | STR / CON / DEX / APP | EDU | MOV |
|---|---|---|---|
| 0–39 | 0 | 0 | 0 |
| 40–49 | −5 | +5 | −1 |
| 50–59 | −10 | +10 | −2 |
| 60–69 | −15 | +15 | −3 |
| 70–79 | −20 | +20 | −4 |
| 80+ | −25 | +25 | −5 |

## 附录 B：伤害加值 / Build（`coc-derived.ts`）

| STR+SIZ | DB | Build |
|---|---|---|
| 0–64 | −2 | −2 |
| 65–84 | −1 | −1 |
| 85–124 | 0 | 0 |
| 125–164 | 1d4 | +1 |
| 165–204 | 1d6 | +2 |
| 205–284 | 2d6 | +3 |
| 285–364 | 3d6 | +4 |
| 365–444 | 4d6 | +5 |
| 445–524 | 5d6 | +6 |

再往上每 80 点 +1d6 / Build +1（表尾外推，不再停在 2d6）。

## 附录 C：疯狂表（`coc-data.ts`）

- 即时症状 10 条、总结症状 10 条；
- 恐惧症 100 条、狂躁症 100 条（`COC_MADNESS`）。

## 测试脚本

纯逻辑（`npx tsx`，固定 rng）：

```bash
npx tsx tools/check-coc-sheet.mjs   # 任务 1/3：66 技能、职业、点数制
npx tsx tools/check-derived.mjs     # 任务 7：年龄 / DB / MOV
npx tsx tools/check-overflow.mjs    # 任务 4：属性触顶
npx tsx tools/check-sanity.mjs      # 任务 6：理智与疯狂
npx tsx tools/check-checkprompt.mjs # 任务 2：推骰 / 幸运
npx tsx tools/check-secret.mjs      # 任务 5：暗骰标记
npx tsx tools/check-wounds.mjs      # 任务 8：伤害与生死
npx tsx tools/check-equipment.mjs   # 任务 9：武器 / 护甲 / 资产
npx tsx tools/check-opposed.mjs     # 任务 10：对抗
npx tsx tools/check-spells.mjs      # 任务 11：法术
npx tsx tools/check-rhythm.mjs      # 任务 12：成长 / 时钟 / 幸运
```

回归：`npx tsx tools/check-coc.mjs`（原有 36 项）。
数据再生成：`python tools/gen-coc-data.py`（只读参考卡，不改 xlsx）。
