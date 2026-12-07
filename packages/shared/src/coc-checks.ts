/**
 * 世界树 · COC 7 版检定引擎（完整）
 *
 * 这里放的都是纯函数：给定状态与随机源，返回结果，不碰数据库、不发请求。
 * 覆盖：
 *   - 理智检定（SAN check）与疯狂
 *   - 对抗检定（opposed）
 *   - 战斗：先攻、攻击对抗闪避/格斗、伤害、重伤、濒死
 *   - 团队检定（领队 + 帮手奖励骰）
 *   - 连续检定（累计成功数）
 *   - 技能成长（幕间提升）
 */

import { rollDelta, rollDie, type Rng } from './dice.js';
import { damageBonusExpr } from './coc-derived.js';
import { COC_MADNESS } from './coc-data.js';
import { mythosValue, resourceMax, resourceValue, withResource } from './sheet.js';
import type {
  CheckDifficulty,
  CheckOutcome,
  CheckResult,
  CocSheet,
  CombatState,
  Combatant,
  RulePack,
  SanityState,
} from './types.js';

/* ------------------------------------------------------------------ */
/* 基础                                                                */
/* ------------------------------------------------------------------ */

const OUTCOME_RANK: Record<CheckOutcome, number> = {
  fumble: -1,
  fail: 0,
  regular: 1,
  hard: 2,
  extreme: 3,
  critical: 4,
};

export function outcomeRank(o: CheckOutcome): number {
  return OUTCOME_RANK[o] ?? 0;
}

export const COMBAT_SKILLS = ['格斗', '射击', '闪避'] as const;

/* ------------------------------------------------------------------ */
/* 理智检定                                                            */
/* ------------------------------------------------------------------ */

export interface SanCheckSpec {
  /** 成功时损失的表达式，如 "0" / "1d4" */
  successLoss?: string;
  /** 失败时损失的表达式，如 "1d10" */
  failLoss: string;
  /** 触发源描述，写进日志 */
  reason?: string;
}

export interface SanCheckOutcome {
  /** 以当前 SAN 值为目标掷的那一次 d100 */
  check: CheckResult;
  /** 实际扣除的理智值 */
  loss: number;
  /** 损失的表达式（如 1/1d10） */
  expression: string;
  /** 是否陷入临时疯狂 */
  temporaryInsane: boolean;
  /** 疯狂发作的表现（即时症状） */
  bout?: string;
  /** 是否触发不定性疯狂（一天累计损失 ≥ 当前 SAN 的 1/5） */
  indefiniteInsane: boolean;
  /** 不定性疯狂的总结症状 */
  summaryBout?: string;
  /** 本次发作新增的恐惧症 / 躁狂症 */
  phobia?: string;
  mania?: string;
  /** 精神固化是否生效（SAN < 神话，损失减半） */
  mythosArmor: boolean;
  /** 是否永久疯狂（SAN 归零） */
  permanentInsane: boolean;
  /** 新的理智值 */
  sanAfter: number;
  /** SAN 上限（99 − 神话） */
  sanMax: number;
  /** 当天累计损失 */
  todayLoss: number;
  /** 结算后的理智状态（可直接写回 state.sanity） */
  sanity: SanityState;
  detail: string;
}

export interface SanCheckOptions {
  /** 上一条理智状态；老存档没有就传 undefined */
  sanity?: SanityState;
  /** 由回合数折算的「第几天」；跨天重置当日损失 */
  dayKey?: number;
  /** 克苏鲁神话技能值；省略时从面板读 */
  mythos?: number;
}

const EMPTY_SANITY: SanityState = { todayLoss: 0, dayKey: 0, bouts: [], phobias: [], manias: [] };

/** 疯狂即时症状（来自 coc-data 的疯狂表） */
const BOUTS = COC_MADNESS.immediate;
/** 疯狂总结症状 */
const SUMMARY_BOUTS = COC_MADNESS.summary;

/**
 * 理智检定：以当前 SAN 为目标掷骰。
 *
 * 失败按 failLoss 扣，成功按 successLoss 扣（COC7 里是「1/1d10」这种写法）。
 * 单次损失 ≥5 → 临时疯狂（INT 检定成功才发作）。
 * 一天累计损失 ≥ 当前 SAN 的 1/5 → 不定性疯狂（任务 6）。
 * 精神固化（`pack.mythosArmor`）：SAN < 克苏鲁神话时损失减半。
 * SAN 上限 = 99 − 神话。
 *
 * SAN 用哪个资源、疯狂判定用哪个属性，都由规则包声明：
 *  - `sanityResource`（默认 'san'）
 *  - `sanityBoutAttribute`（默认 'INT'）
 * 这样换成「理智/意志」叫法不同的规则书也不用改代码。
 */
export function sanCheck(
  sheet: CocSheet,
  spec: SanCheckSpec,
  pack: RulePack,
  rng: Rng,
  rollSkill: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult,
  options: SanCheckOptions = {},
): SanCheckOutcome {
  const sanKey = pack.sanityResource || 'san';
  const sanBefore = resourceValue(sheet, sanKey);
  const target = Math.max(1, Math.min(99, sanBefore));
  const check = rollSkill('理智', target, 'regular');

  const failExpr = spec.failLoss || '1d6';
  const successExpr = spec.successLoss ?? '0';
  const expression = `${successExpr}/${failExpr}`;

  const lossExpr = check.success ? successExpr : failExpr;
  let loss = lossExpr === '0' || !lossExpr ? 0 : Math.max(0, rollDelta(lossExpr, rng));

  const mythos = options.mythos ?? mythosValue(sheet);
  // 精神固化：SAN 低于神话时损失减半（向下取整）
  const armorApplied = !!pack.mythosArmor && sanBefore < mythos && loss > 0;
  if (armorApplied) loss = Math.floor(loss / 2);

  const sanMax = Math.max(0, 99 - mythos);
  const sanAfter = Math.min(sanMax, Math.max(0, sanBefore - loss));
  const temporaryInsane = loss >= 5 && pack.sanity;

  // ---- 理智状态：跨天重置当日损失，累计判定不定性疯狂 ----
  const prev = options.sanity ?? EMPTY_SANITY;
  const dayKey = options.dayKey ?? prev.dayKey ?? 0;
  const sameDay = prev.dayKey === dayKey;
  const todayLoss = (sameDay ? prev.todayLoss : 0) + loss;
  const indefiniteThreshold = Math.max(1, Math.ceil(Math.max(1, sanBefore) / 5));
  const newlyIndefinite = pack.sanity && todayLoss >= indefiniteThreshold;
  const indefinite = !!prev.indefinite || newlyIndefinite;

  let bout: string | undefined;
  if (temporaryInsane) {
    // 临时疯狂：INT 检定「成功反而糟糕」——记住了才疯
    const boutKey = pack.sanityBoutAttribute || 'INT';
    const intTarget = sheet.attributes[boutKey] ?? sheet.attributes[boutKey.toUpperCase()] ?? 50;
    const intCheck = rollSkill('智力', intTarget, 'regular');
    if (intCheck.success && BOUTS.length) bout = BOUTS[rollDie(BOUTS.length, rng) - 1];
  }

  // 不定性疯狂发作：抽一条「总结症状」
  let summaryBout: string | undefined;
  if (newlyIndefinite && SUMMARY_BOUTS.length) {
    summaryBout = SUMMARY_BOUTS[rollDie(SUMMARY_BOUTS.length, rng) - 1];
  }

  // 恐惧 / 躁狂发作时，从 100 条症状表里抽一条结构化记录
  let phobia: string | undefined;
  let mania: string | undefined;
  const triggerText = `${bout ?? ''}${summaryBout ?? ''}`;
  if (triggerText.includes('恐惧') && COC_MADNESS.phobias.length) {
    phobia = COC_MADNESS.phobias[rollDie(COC_MADNESS.phobias.length, rng) - 1];
  }
  if (triggerText.includes('躁狂') && COC_MADNESS.manias.length) {
    mania = COC_MADNESS.manias[rollDie(COC_MADNESS.manias.length, rng) - 1];
  }

  const sanity: SanityState = {
    todayLoss,
    dayKey,
    indefinite: indefinite || undefined,
    bouts: [...prev.bouts, ...(bout ? [bout] : []), ...(summaryBout ? [summaryBout] : [])].slice(-20),
    phobias: phobia ? [...prev.phobias, phobia] : [...prev.phobias],
    manias: mania ? [...prev.manias, mania] : [...prev.manias],
  };

  const permanentInsane = sanAfter <= 0;

  const bits = [`理智检定 ${check.roll}/${target}`, check.label, `失去 ${loss} 点理智`];
  if (armorApplied) bits.push(`精神固化（SAN ${sanBefore} < 神话 ${mythos}，损失减半）`);
  if (temporaryInsane) bits.push(bout ? `临时疯狂：${bout}` : '临时疯狂（未发作）');
  if (newlyIndefinite) bits.push(`不定性疯狂：当日累计 ${todayLoss} ≥ ${indefiniteThreshold}`);
  if (permanentInsane) bits.push('永久疯狂');

  return {
    check,
    loss,
    expression,
    temporaryInsane,
    bout,
    indefiniteInsane: newlyIndefinite,
    summaryBout,
    phobia,
    mania,
    mythosArmor: armorApplied,
    permanentInsane,
    sanAfter,
    sanMax,
    todayLoss,
    sanity,
    detail: bits.join('，'),
  };
}

/* ------------------------------------------------------------------ */
/* 对抗检定                                                            */
/* ------------------------------------------------------------------ */

export interface OpposedInput {
  /** 主动方 */
  actor: { name: string; skill: string; target: number; difficulty?: CheckDifficulty };
  /** 被动方 */
  target: { name: string; skill: string; target: number; difficulty?: CheckDifficulty };
}

export interface OpposedOutcome {
  actorCheck: CheckResult;
  targetCheck: CheckResult;
  /** 谁赢了；平局时为 'tie' */
  winner: 'actor' | 'target' | 'tie';
  /** 差值（成功等级之差） */
  margin: number;
  detail: string;
}

/**
 * 对抗检定：双方各掷，比成功等级；同级时技能值高者胜。
 */
export function opposedCheck(
  input: OpposedInput,
  rollSkill: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult,
): OpposedOutcome {
  const actorCheck = rollSkill(input.actor.skill, input.actor.target, input.actor.difficulty ?? 'regular');
  const targetCheck = rollSkill(input.target.skill, input.target.target, input.target.difficulty ?? 'regular');

  const ra = outcomeRank(actorCheck.outcome);
  const rt = outcomeRank(targetCheck.outcome);

  let winner: OpposedOutcome['winner'] = 'tie';
  let margin = ra - rt;

  if (ra !== rt) {
    winner = ra > rt ? 'actor' : 'target';
  } else if (ra > 0) {
    // 同级：技能值高者胜
    if (input.actor.target !== input.target.target) {
      winner = input.actor.target > input.target.target ? 'actor' : 'target';
      margin = 0;
    }
  }

  const who =
    winner === 'actor' ? input.actor.name : winner === 'target' ? input.target.name : '平手';
  const detail =
    `${input.actor.name} ${input.actor.skill} ${actorCheck.roll}/${input.actor.target}（${actorCheck.label}）` +
    ` vs ${input.target.name} ${input.target.skill} ${targetCheck.roll}/${input.target.target}（${targetCheck.label}）` +
    ` → ${who}`;

  return { actorCheck, targetCheck, winner, margin, detail };
}

/* ------------------------------------------------------------------ */
/* 战斗                                                                */
/* ------------------------------------------------------------------ */

/** 伤害加值：按 STR+SIZ 查表（完整表在 coc-derived.ts，含 205+/285+/365+） */
export function damageBonus(str: number, siz: number): string {
  return damageBonusExpr(str, siz);
}

export interface Weapon {
  name: string;
  damage: string;
  /** 使用哪个技能 */
  skill: string;
  /** 是否吃伤害加值 */
  usesDb?: boolean;
  range?: string;
  /** 故障值（掷 1D100 ≥ 此值卡壳）；没有则不判 */
  malfunction?: number;
  /** 是否贯穿武器（极难/大成功时伤害最大化并追加一次） */
  impale?: boolean;
}

export const WEAPONS: Record<string, Weapon> = {
  拳头: { name: '拳头', damage: '1d3', skill: '格斗', usesDb: true },
  踢击: { name: '踢击', damage: '1d3', skill: '格斗', usesDb: true },
  小刀: { name: '小刀', damage: '1d4', skill: '格斗', usesDb: true },
  棍棒: { name: '棍棒', damage: '1d6', skill: '格斗', usesDb: true },
  斧头: { name: '斧头', damage: '1d8+2', skill: '格斗', usesDb: true },
  手枪: { name: '手枪', damage: '1d10', skill: '射击', range: '15 码' },
  步枪: { name: '步枪', damage: '2d6', skill: '射击', range: '50 码' },
  霰弹枪: { name: '霰弹枪', damage: '4d6', skill: '射击', range: '10 码' },
};

/** 把 "1d8+db" 里的 db 替换成实际表达式 */
export function resolveDamageExpr(weapon: Weapon, db: string): string {
  let expr = weapon.damage;
  if (!weapon.usesDb) return expr;
  if (db === '0') return expr;
  if (db.startsWith('-')) {
    // 负数加值：直接扣固定值
    const n = Number(db);
    return `${expr}${n}`; // 如 "1d4-1"
  }
  return `${expr}+${db}`;
}

export interface AttackResult {
  attack: CheckResult;
  defense?: CheckResult;
  hit: boolean;
  /** 是否暴击（极难成功） */
  critical: boolean;
  damage: number;
  damageExpr: string;
  /** 是否造成重伤 */
  majorWound: boolean;
  /** 目标是否进入濒死 */
  dying: boolean;
  /** 目标是否昏迷（未重伤但 HP 归零） */
  unconscious?: boolean;
  /** 武器是否卡壳/故障 */
  jammed?: boolean;
  /** 被护甲吸收的伤害 */
  armorAbsorbed?: number;
  /** 是否贯穿 */
  impaled?: boolean;
  detail: string;
}

/** 取伤害表达式的最大值（贯穿武器用），如 "1d8+2" → 10 */
export function maxDamageOf(expr: string): number {
  const m = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(expr.trim());
  if (!m) {
    const n = Number(expr);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }
  const count = m[1] ? Number(m[1]) : 1;
  const faces = Number(m[2]);
  const mod = m[3] ? Number(m[3]) : 0;
  return Math.max(0, count * faces + mod);
}

/**
 * 一次攻击：攻击方掷格斗/射击，防守方可以选择闪避或格斗反击。
 *
 * 任务 9 补齐：故障值（卡壳）、护甲减伤（不为负）、贯穿（极难/大成功
 * 时伤害最大化并追加一次）。所有随机仍只走传入的 rng。
 */
export function resolveAttack(input: {
  weapon: Weapon;
  attacker: { name: string; skillValue: number; db: string; difficulty?: CheckDifficulty };
  defender: { name: string; skill: string; skillValue: number; hp: number; hpMax: number; armor?: number };
  defenderChoice?: 'dodge' | 'fightBack';
  rng: Rng;
  rollSkill: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult;
}): AttackResult {
  const { weapon, attacker, defender, rng } = input;
  const attack = input.rollSkill(weapon.skill, attacker.skillValue, attacker.difficulty ?? 'regular');

  // 故障判定：1D100 ≥ 故障值 → 卡壳，本次必定不命中
  let jammed = false;
  if (typeof weapon.malfunction === 'number' && weapon.malfunction < 100) {
    const jamRoll = rollDie(100, rng);
    jammed = jamRoll >= weapon.malfunction;
  }

  const defenseSkill = (input.defenderChoice ?? 'dodge') === 'fightBack' ? '格斗' : '闪避';
  const defense = input.rollSkill(defenseSkill, defender.skillValue, 'regular');

  const ar = outcomeRank(attack.outcome);
  const dr = outcomeRank(defense.outcome);

  const critical = attack.outcome === 'extreme' || attack.outcome === 'critical';
  const hit = !jammed && ar > dr && ar > 0;

  let damage = 0;
  let damageExpr = resolveDamageExpr(weapon, attacker.db);
  let impaled = false;
  if (hit) {
    if (critical && weapon.impale) {
      // 贯穿：最大伤害 + 再掷一次
      impaled = true;
      damage = maxDamageOf(damageExpr) + Math.max(0, rollDelta(damageExpr, rng));
    } else if (critical && !damageExpr.includes('d')) {
      damage = Number(damageExpr) || 0;
    } else {
      damage = Math.max(0, rollDelta(damageExpr, rng));
      if (critical) damage = Math.max(damage, Math.floor(damage * 1.5));
    }
  }

  // 护甲减伤：吸收量不超过实际伤害，扣完最低 0
  const armor = Math.max(0, Math.round(defender.armor ?? 0));
  const armorAbsorbed = Math.min(damage, armor);
  damage = Math.max(0, damage - armor);

  const majorWound = damage >= Math.max(1, Math.ceil(defender.hpMax / 2));
  const hpAfter = Math.max(0, defender.hp - damage);
  const dying = hpAfter <= 0 && majorWound;
  const unconscious = hpAfter <= 0 && !majorWound;

  const bits = [
    `${weapon.name}：${attack.skill} ${attack.roll}/${attacker.skillValue}（${attack.label}）`,
    `对 ${defender.name} 的${defenseSkill} ${defense.roll}/${defender.skillValue}（${defense.label}）`,
  ];
  if (jammed) bits.push('武器卡壳（故障）');
  else if (!hit) bits.push('未命中');
  else {
    bits.push(`命中，伤害 ${damage}（${damageExpr}${impaled ? '，贯穿' : ''}）`);
    if (armorAbsorbed > 0) bits.push(`护甲吸收 ${armorAbsorbed}`);
  }
  if (majorWound) bits.push('造成重伤');
  if (dying) bits.push('目标濒死');
  else if (unconscious) bits.push('目标昏迷');

  return {
    attack,
    defense,
    hit,
    critical,
    damage,
    damageExpr,
    majorWound,
    dying,
    unconscious,
    jammed,
    armorAbsorbed,
    impaled,
    detail: bits.join('，'),
  };
}

/** 濒死：每轮体质检定，失败即死亡 */
export function dyingCheck(
  sheet: CocSheet,
  rng: Rng,
  rollSkill: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult,
): { survived: boolean; check: CheckResult; detail: string } {
  const conKey = 'CON';
  const con = sheet.attributes[conKey] ?? sheet.attributes[conKey.toLowerCase()] ?? 50;
  const check = rollSkill('体质', con, 'regular');
  return {
    survived: check.success,
    check,
    detail: `濒死体质检定 ${check.roll}/${con}（${check.label}）→ ${check.success ? '撑住了' : '死亡'}`,
  };
}

/* ------------------------------------------------------------------ */
/* 战斗状态                                                            */
/* ------------------------------------------------------------------ */

export function makeCombatant(input: {
  id: string;
  name: string;
  memberId?: string | null;
  dex: number;
  hp: number;
  hpMax: number;
}): Combatant {
  return {
    id: input.id,
    name: input.name,
    memberId: input.memberId ?? null,
    dex: input.dex,
    hp: input.hp,
    hpMax: input.hpMax,
    initiative: input.dex,
    majorWound: false,
    dying: false,
    unconscious: false,
    conditions: [],
  };
}

/** 按 DEX 从高到低排先攻 */
export function rollInitiative(combatants: Combatant[], rng: Rng): Combatant[] {
  return [...combatants]
    .map((c) => ({ ...c, initiative: c.dex + rollDie(10, rng) / 10 }))
    .sort((a, b) => b.initiative - a.initiative);
}

export function startCombat(combatants: Combatant[], rng: Rng): CombatState {
  const ordered = rollInitiative(combatants, rng);
  return {
    active: true,
    round: 1,
    order: ordered.map((c) => c.id),
    turnIndex: 0,
    combatants: ordered,
    log: [`战斗开始：${ordered.map((c) => `${c.name}(DEX ${c.dex})`).join(' → ')}`],
  };
}

export function currentCombatant(combat: CombatState): Combatant | null {
  const id = combat.order[combat.turnIndex];
  return combat.combatants.find((c) => c.id === id) ?? null;
}

/** 把伤害应用到战斗单位上，处理重伤 / 昏迷 / 濒死的**显式顺序**（任务 8） */
export interface DamageApplyResult {
  combatant: Combatant;
  notes: string[];
  /** 重伤且 HP>0 时的体质检定（传了 rollSkill 才掷） */
  conCheck?: CheckResult;
  /** 本次是否因重伤昏迷 */
  knockedOut: boolean;
}

/**
 * 规则顺序（AGENT-TASK 任务 8）：
 *  1. 单次伤害 ≥ ceil(HPmax/2) → 重伤
 *  2. 重伤且 HP>0 → CON 失败则昏迷
 *  3. HP=0 且未重伤 → 昏迷（**不是濒死**）
 *  4. HP=0 且重伤 → 濒死（每轮 CON 失败死亡，见 dyingCheck）
 *
 * 旧实现只要 HP 归零就进濒死，把「轻伤晕过去」和「被打到濒死」混成一件事。
 */
export function applyDamage(
  combatant: Combatant,
  damage: number,
  majorWound: boolean,
  options: {
    con?: number;
    rollSkill?: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult;
  } = {},
): DamageApplyResult {
  const notes: string[] = [];
  const hpMax = Math.max(1, combatant.hpMax);
  const dmg = Math.max(0, Math.round(damage));
  const hp = Math.max(0, combatant.hp - dmg);
  const major = majorWound || dmg >= Math.ceil(hpMax / 2);
  const next: Combatant = {
    ...combatant,
    hp,
    conditions: [...combatant.conditions],
    majorWound: combatant.majorWound || major,
  };

  if (major && !combatant.majorWound) {
    next.conditions.push('重伤');
    notes.push(`${next.name} 遭受重伤`);
  }

  let conCheck: CheckResult | undefined;
  let knockedOut = false;

  // 2. 重伤但还清醒 → CON 检定，失败昏迷
  if (major && hp > 0 && typeof options.con === 'number' && options.rollSkill) {
    conCheck = options.rollSkill('体质', options.con, 'regular');
    if (!conCheck.success) {
      knockedOut = true;
      next.unconscious = true;
      next.conditions.push('昏迷');
      notes.push(`${next.name} 因重伤昏迷（体质检定失败）`);
    }
  }

  // 3/4. HP 归零：重伤才是濒死，否则只是昏迷
  if (hp <= 0) {
    if (next.majorWound) {
      next.dying = true;
      next.unconscious = false;
      next.conditions.push('濒死');
      notes.push(`${next.name} 陷入濒死`);
    } else {
      next.unconscious = true;
      next.dying = false;
      next.conditions.push('昏迷');
      notes.push(`${next.name} 因失血昏迷（未重伤）`);
    }
  }

  return { combatant: next, notes, conCheck, knockedOut };
}

/* ------------------------------------------------------------------ */
/* 急救 / 医学 / 自然恢复 / 环境伤害（任务 8）                            */
/* ------------------------------------------------------------------ */

/** 急救：稳定濒死，回复 1 点 HP */
export function useFirstAid(input: {
  hp: number;
  dying: boolean;
  target: number;
  rollSkill: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult;
}): { success: boolean; stabilized: boolean; healed: number; hpAfter: number; check: CheckResult; detail: string } {
  const check = input.rollSkill('急救', input.target, 'regular');
  const success = check.success;
  const healed = success ? 1 : 0;
  return {
    success,
    stabilized: success && input.dying,
    healed,
    hpAfter: input.hp + healed,
    check,
    detail: success
      ? `急救成功：${input.dying ? '摆脱濒死，' : ''}回复 1 点 HP`
      : '急救失败：伤情没有稳定',
  };
}

/** 医学：治疗回复 1D3 点 HP（急救之后的后续治疗） */
export function useMedicine(input: {
  hp: number;
  target: number;
  rng: Rng;
  rollSkill: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult;
}): { success: boolean; healed: number; hpAfter: number; check: CheckResult; detail: string } {
  const check = input.rollSkill('医学', input.target, 'regular');
  const healed = check.success ? rollDie(3, input.rng) : 0;
  return {
    success: check.success,
    healed,
    hpAfter: input.hp + healed,
    check,
    detail: check.success ? `医学治疗成功：回复 ${healed} 点 HP` : '医学治疗失败：没有起色',
  };
}

/**
 * 自然恢复：
 *  - 未重伤：每天 +1 HP；
 *  - 重伤：每周做一次体质检定，成功 +1D3。
 */
export function naturalRecovery(input: {
  hp: number;
  hpMax: number;
  majorWound: boolean;
  con?: number;
  rng: Rng;
  rollSkill?: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult;
}): { hpAfter: number; healed: number; success: boolean; check?: CheckResult; detail: string } {
  if (!input.majorWound) {
    return {
      hpAfter: Math.min(input.hpMax, input.hp + 1),
      healed: 1,
      success: true,
      detail: '未重伤：自然恢复 1 点 HP',
    };
  }
  if (typeof input.con !== 'number' || !input.rollSkill) {
    return { hpAfter: input.hp, healed: 0, success: false, detail: '重伤恢复需要体质检定' };
  }
  const check = input.rollSkill('体质', input.con, 'regular');
  const healed = check.success ? rollDie(3, input.rng) : 0;
  return {
    hpAfter: Math.min(input.hpMax, input.hp + healed),
    healed,
    success: check.success,
    check,
    detail: check.success ? `重伤恢复检定成功：+${healed} HP` : '重伤恢复检定失败：本周没有恢复',
  };
}

export type EnvironmentHazard = 'fall-grass' | 'fall-concrete' | 'fire' | 'drowning' | 'electricity';

/** 环境伤害表达式（每 10 英尺 / 每轮） */
export const ENVIRONMENT_DAMAGE: Record<EnvironmentHazard, { expr: string; unit: string; note: string }> = {
  'fall-grass': { expr: '1d6', unit: '每 10 英尺', note: '摔在草地、泥地等软地面' },
  'fall-concrete': { expr: '1d10', unit: '每 10 英尺', note: '摔在混凝土、岩石等硬地面' },
  fire: { expr: '1d6', unit: '每轮', note: '普通火焰灼烧' },
  drowning: { expr: '1d6', unit: '每轮', note: '溺水 / 窒息（CON 检定失败后）' },
  electricity: { expr: '1d10', unit: '每次', note: '强电流' },
};

/** 掷一次环境伤害；距离按 10 英尺一段折算（坠落） */
export function rollEnvironmentDamage(
  hazard: EnvironmentHazard,
  rng: Rng,
  distanceFeet = 10,
): { damage: number; expr: string; detail: string } {
  const def = ENVIRONMENT_DAMAGE[hazard];
  const segments =
    hazard === 'fall-grass' || hazard === 'fall-concrete'
      ? Math.max(1, Math.ceil(distanceFeet / 10))
      : 1;
  let damage = 0;
  for (let i = 0; i < segments; i++) damage += Math.max(0, rollDelta(def.expr, rng));
  return {
    damage,
    expr: segments > 1 ? `${def.expr}×${segments}` : def.expr,
    detail: `环境伤害（${def.note}）：${damage} 点`,
  };
}

/** 推进到下一个行动者，一轮结束则 round+1 */
export function advanceCombatTurn(combat: CombatState): CombatState {
  let index = combat.turnIndex + 1;
  let round = combat.round;
  if (index >= combat.order.length) {
    index = 0;
    round += 1;
  }
  return { ...combat, turnIndex: index, round };
}

/* ------------------------------------------------------------------ */
/* 团队检定                                                            */
/* ------------------------------------------------------------------ */

export interface TeamCheckOutcome {
  leaderCheck: CheckResult;
  /** 帮手数量（最多 2 个奖励骰） */
  helpers: number;
  bonus: number;
  success: boolean;
  detail: string;
}

/**
 * 团队检定：由技能最高的人领队，每个帮手给 1 个奖励骰（最多 2）。
 * 全员失败才算失败。
 */
export function teamCheck(input: {
  skill: string;
  members: { name: string; value: number }[];
  rollSkill: (skill: string, target: number, difficulty?: CheckDifficulty, bonus?: number) => CheckResult;
}): TeamCheckOutcome {
  if (!input.members.length) {
    throw new Error('团队检定需要至少一名成员');
  }
  const sorted = [...input.members].sort((a, b) => b.value - a.value);
  const leader = sorted[0];
  const helpers = Math.min(2, sorted.length - 1);
  const leaderCheck = input.rollSkill(input.skill, leader.value, 'regular', helpers);

  return {
    leaderCheck,
    helpers,
    bonus: helpers,
    success: leaderCheck.success,
    detail:
      `团队检定：${leader.name} 领队 ${input.skill} ${leaderCheck.roll}/${leader.value}` +
      (helpers ? `（${helpers} 个奖励骰）` : '') +
      ` → ${leaderCheck.label}`,
  };
}

/* ------------------------------------------------------------------ */
/* 连续检定                                                            */
/* ------------------------------------------------------------------ */

export interface ExtendedCheckState {
  skill: string;
  /** 需要累计的成功次数 */
  required: number;
  /** 已累计 */
  progress: number;
  /** 允许的失败次数 */
  failuresAllowed: number;
  failures: number;
  done: boolean;
  failed: boolean;
}

export function startExtendedCheck(input: {
  skill: string;
  required: number;
  failuresAllowed?: number;
}): ExtendedCheckState {
  return {
    skill: input.skill,
    required: Math.max(1, input.required),
    progress: 0,
    failuresAllowed: input.failuresAllowed ?? 0,
    failures: 0,
    done: false,
    failed: false,
  };
}

export function progressExtended(
  state: ExtendedCheckState,
  check: CheckResult,
): { state: ExtendedCheckState; detail: string } {
  const next: ExtendedCheckState = { ...state };
  if (check.success) {
    // 极难/大成功算 2 次进度
    const step = outcomeRank(check.outcome) >= 3 ? 2 : 1;
    next.progress = Math.min(next.required, next.progress + step);
  } else {
    next.failures += 1;
  }
  next.done = next.progress >= next.required;
  next.failed = !next.done && next.failures > next.failuresAllowed;
  return {
    state: next,
    detail: `连续检定 ${next.skill}：${next.progress}/${next.required}${next.done ? '（完成）' : next.failed ? '（中断）' : ''}`,
  };
}

/* ------------------------------------------------------------------ */
/* 技能成长                                                            */
/* ------------------------------------------------------------------ */

export interface ImprovementResult {
  skill: string;
  before: number;
  roll: number;
  grew: boolean;
  gained: number;
  after: number;
  detail: string;
}

/**
 * 技能成长：幕间对「用过且成功过」的技能各掷一次 d100。
 * 掷出 > 当前技能值（或 >95）→ +1d10。
 *
 * 任务 12 修正：旧实现是 `1 + rollDie(10)`，等于必得 2–11 点；
 * 官方是掷 1D10（1–10）。
 */
export function improvementCheck(skill: string, value: number, rng: Rng): ImprovementResult {
  const roll = rollDie(100, rng);
  const threshold = Math.min(value, 95);
  const grew = roll > threshold || roll > 95;
  const gained = grew ? rollDie(10, rng) : 0;
  const after = Math.min(99, value + gained);
  return {
    skill,
    before: value,
    roll,
    grew,
    gained,
    after,
    detail: `技能成长 ${skill}：掷 ${roll} vs ${threshold} → ${grew ? `+${gained}（${value}→${after}）` : '无提升'}`,
  };
}

/** 从技能表里取出值；技能表里没有时回落到属性，最后才返回 null */export function skillValueOf(sheet: CocSheet | undefined, skill: string): number | null {
  if (!sheet) return null;
  const hit = sheet.skills.find((s) => s.name === skill);
  if (hit) return hit.value;
  // 允许直接拿属性当检定目标（D&D 的「力量检定」、COC 的「力量对抗」）
  if (typeof sheet.attributes[skill] === 'number') return sheet.attributes[skill];
  const key = Object.keys(sheet.attributes).find((k) => k.toUpperCase() === skill.toUpperCase());
  return key ? sheet.attributes[key] : null;
}

/* ------------------------------------------------------------------ */
/* 精神分析治疗（任务 6）                                                */
/* ------------------------------------------------------------------ */

export interface TherapyResult {
  /** 本月治疗是否成功 */
  success: boolean;
  roll: number;
  threshold: number;
  /** 回复的 SAN */
  sanGain: number;
  /** 是否脱离不定性疯狂 */
  recovered: boolean;
  sanity: SanityState;
  detail: string;
}

/**
 * 每月一次的精神分析 / 收容治疗。
 *
 * 私人或家庭护理（默认）：1D100 ≤ 95（或 ≤ 精神分析技能）成功，回复 1D3 SAN，
 * 随后做一次意志检定，成功则脱离不定性疯狂。
 * 收容机构：1D100 ≤ 50 成功，回复 3 点 SAN，同样要过意志检定。
 *
 * 纯函数：不读真实时间，`month` 由调用方在回合/场景里推进。
 */
export function psychoanalysisTherapy(input: {
  sanity: SanityState;
  sheet: CocSheet;
  rng: Rng;
  rollSkill: (skill: string, target: number, difficulty?: CheckDifficulty) => CheckResult;
  institution?: boolean;
  /** 精神分析技能值；省略时从面板读 */
  skillValue?: number;
}): TherapyResult {
  const { sanity, sheet, rng } = input;
  const institution = !!input.institution;
  const skill =
    input.skillValue ??
    skillValueOf(sheet, '精神分析') ??
    0;
  let threshold = institution ? 50 : 95;
  if (!institution && skill > threshold) threshold = Math.min(99, skill);

  const roll = rollDie(100, rng);
  const success = roll <= threshold;
  let sanGain = 0;
  let recovered = false;

  if (success) {
    sanGain = institution ? 3 : rollDie(3, rng);
    const pow = sheet.attributes.POW ?? 50;
    const will = input.rollSkill('意志', pow, 'regular');
    recovered = will.success;
  }

  const next: SanityState = {
    ...sanity,
    todayLoss: sanity.todayLoss,
    bouts: [...sanity.bouts],
    phobias: [...sanity.phobias],
    manias: [...sanity.manias],
    indefinite: recovered ? undefined : sanity.indefinite,
  };

  const detail = success
    ? `治疗检定 ${roll}/${threshold} 成功，回复 ${sanGain} 点 SAN${recovered ? '，脱离不定性疯狂' : '，仍需继续治疗'}`
    : `治疗检定 ${roll}/${threshold} 失败，本月没有进展`;

  return { success, roll, threshold, sanGain, recovered, sanity: next, detail };
}

/* ------------------------------------------------------------------ */
/* 章节幸运恢复（任务 12）                                               */
/* ------------------------------------------------------------------ */

/**
 * 进入新章节时恢复幸运。规则包没声明 `luckRecover.perChapter` 就不恢复
 * （默认关闭，避免把 COC 的「幸运是稀缺资源」改成无限资源）。
 */
export function recoverLuckOnChapter(
  sheet: CocSheet,
  pack: RulePack,
): { sheet: CocSheet; recovered: number } {
  const amount = Math.max(0, Math.round(pack.luckRecover?.perChapter ?? 0));
  if (!amount) return { sheet, recovered: 0 };
  const cur = resourceValue(sheet, 'luck');
  const max = resourceMax(sheet, 'luck') || cur;
  const next = Math.min(max, cur + amount);
  return { sheet: withResource(sheet, 'luck', next), recovered: next - cur };
}
