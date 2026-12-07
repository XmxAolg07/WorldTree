/**
 * 世界树 · 角色面板的读写与迁移
 *
 * 面板的**结构**由规则书声明（`RulePack.sheetSchema`），
 * 面板的**数据**是通用键值（`CocSheet`）。这个文件负责把两者对上：
 *
 *   - 按 schema 新建一份面板           createSheetFromSchema()
 *   - 读资源值 / 上限                  resourceValue() / resourceMax()
 *   - 按 schema 算派生项               computeDerived()
 *   - 换规则书时迁移旧面板             migrateSheet()
 *
 * 之所以要有 migrateSheet：玩家可能拿一张 COC 卡去跑 D&D 世界。
 * 硬把两套字段互塞会丢数据，所以这里只做「能对上就对、对不上就留着」，
 * 不删除任何已有字段。
 */

import { evaluateFormula, evalDiceFormula, expandDice } from './formula.js';
import { applyAgeToAttributes, buildOf, damageBonusOf, moveRate } from './coc-derived.js';
import { COC_SKILLS } from './coc-data.js';
import type {
  CocSheet,
  RulePack,
  SheetAttributeDef,
  SheetDerivedDef,
  SheetResourceDef,
  SheetSchema,
  SheetSkillDef,
} from './types.js';

/* ------------------------------------------------------------------ */
/* COC 的默认结构（也是旧存档的隐含结构）                                */
/* ------------------------------------------------------------------ */

/** 取注释的第一条要点，作为技能卡的一句话摘要 */
function firstLine(text: string | undefined): string {
  if (!text) return '';
  const line =
    text
      .split(/\n+/)
      .map((s) => s.replace(/^[·•\-*]\s*/, '').trim())
      .find(Boolean) ?? '';
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}

/**
 * COC 7 版的面板结构。
 *
 * 内置的 coc7 / coc-d100 / script-lite 共用它；外部插件如果没写
 * sheetSchema 但想要「COC 那套」，可以直接 import 这个常量。
 */
export const COC_SHEET_SCHEMA: SheetSchema = {
  label: 'COC 7th 调查员',
  attrLabel: '属性',
  resourceLabel: '状态',
  skillLabel: '技能（点击检定）',
  attributes: [
    { key: 'STR', label: '力量', abbr: 'STR', min: 1, max: 99, default: 50, roll: '3d6*5', group: '身体' },
    { key: 'CON', label: '体质', abbr: 'CON', min: 1, max: 99, default: 50, roll: '3d6*5', group: '身体' },
    { key: 'SIZ', label: '体型', abbr: 'SIZ', min: 1, max: 99, default: 50, roll: '3d6*5', group: '身体' },
    { key: 'DEX', label: '敏捷', abbr: 'DEX', min: 1, max: 99, default: 50, roll: '3d6*5', group: '身体' },
    { key: 'APP', label: '外貌', abbr: 'APP', min: 1, max: 99, default: 50, roll: '3d6*5', group: '社交' },
    { key: 'INT', label: '智力', abbr: 'INT', min: 1, max: 99, default: 50, roll: '3d6*5', group: '心智' },
    { key: 'POW', label: '意志', abbr: 'POW', min: 1, max: 99, default: 50, roll: '3d6*5', group: '心智' },
    { key: 'EDU', label: '教育', abbr: 'EDU', min: 1, max: 99, default: 50, roll: '3d6*5', group: '心智' },
    { key: 'LUCK', label: '幸运', abbr: 'LUCK', min: 1, max: 99, default: 50, roll: '3d6*5', group: '心智' },
  ],
  resources: [
    { key: 'hp', label: 'HP', maxFormula: 'floor((CON+SIZ)/10)', color: '#4f8a5b' },
    { key: 'mp', label: 'MP', maxFormula: 'floor(POW/5)', color: '#3d7ea6' },
    { key: 'san', label: 'SAN', maxFormula: 'POW', color: '#7d5a96' },
  ],
  skills: COC_SKILLS.map((s) => ({
    key: s.key,
    label: s.name,
    baseFormula: s.base,
    group: s.group,
    tags: [s.group],
    // 只放一句话摘要：完整注释在 coc-data.ts，由百科单独拉取，
    // 不塞进 /api/rulepacks —— 否则每个客户端启动都要多传几十 KB。
    description: firstLine(s.note),
  })),
  freeSkills: true,
  skillMax: 99,
  // MOV / DB / Build 都是表驱动的（公式语言没有比较与查表），走 kind
  derived: [
    { key: 'MOV', label: 'MOV', kind: 'move', hint: 'DEX 与 SIZ 比较，再减年龄与护甲' },
    { key: 'DB', label: '伤害加值', kind: 'damageBonus', hint: '按 STR+SIZ 查官方 DB 表' },
    { key: 'BUILD', label: 'Build', kind: 'build', hint: '与伤害加值同表' },
  ],
};

/* ------------------------------------------------------------------ */
/* 读取                                                                */
/* ------------------------------------------------------------------ */

/** 取规则包的面板结构；没声明就返回 undefined（表示这套规则不用面板） */
export function getSheetSchema(pack: RulePack | undefined | null): SheetSchema | undefined {
  return pack?.sheetSchema;
}

/** 某个键是否是内置的平铺资源（hp/mp/san/luck） */
const FLAT_RESOURCES = new Set(['hp', 'mp', 'san', 'luck']);

/**
 * 读资源当前值。
 *
 * 内置的 hp/mp/san/luck 存在平铺字段上；其它资源在 `resources`。
 * 调用方不该关心这个区别 —— 一律用这个函数。
 */
export function resourceValue(sheet: CocSheet | undefined | null, key: string): number {
  if (!sheet) return 0;
  if (FLAT_RESOURCES.has(key)) {
    const v = (sheet as unknown as Record<string, unknown>)[key];
    if (typeof v === 'number') return v;
    // luck 缺省时回落到属性里的 LUCK
    if (key === 'luck') return sheet.attributes.LUCK ?? 0;
    return 0;
  }
  return sheet.resources?.[key] ?? 0;
}

/** 读资源上限 */
export function resourceMax(sheet: CocSheet | undefined | null, key: string): number {
  if (!sheet) return 0;
  if (FLAT_RESOURCES.has(key)) {
    const maxKey = key === 'luck' ? 'luckMax' : `${key}Max`;
    const v = (sheet as unknown as Record<string, unknown>)[maxKey];
    if (typeof v === 'number') return v;
    if (key === 'luck') return sheet.attributes.LUCK ?? 0;
    return 0;
  }
  return sheet.resources?.[`${key}Max`] ?? 0;
}

/** 写资源当前值（不可变，返回新面板） */
export function withResource(sheet: CocSheet, key: string, value: number): CocSheet {
  if (FLAT_RESOURCES.has(key)) {
    return { ...sheet, [key]: value } as CocSheet;
  }
  return { ...sheet, resources: { ...(sheet.resources ?? {}), [key]: value } };
}

/** 写资源上限（不可变） */
export function withResourceMax(sheet: CocSheet, key: string, value: number): CocSheet {
  if (FLAT_RESOURCES.has(key)) {
    const maxKey = key === 'luck' ? 'luckMax' : `${key}Max`;
    return { ...sheet, [maxKey]: value } as CocSheet;
  }
  return { ...sheet, resources: { ...(sheet.resources ?? {}), [`${key}Max`]: value } };
}

/** 属性表（算公式用） */
export function attrVars(sheet: CocSheet | undefined | null): Record<string, number> {
  return sheet ? { ...sheet.attributes } : {};
}

/* ------------------------------------------------------------------ */
/* 理智上限（任务 6：SAN 上限 = 99 − 克苏鲁神话）                        */
/* ------------------------------------------------------------------ */

/** 克苏鲁神话技能值；没有这个技能就是 0 */
export function mythosValue(sheet: CocSheet | undefined | null): number {
  const hit = sheet?.skills?.find((s) => s.name.includes('克苏鲁神话'));
  return hit ? Math.max(0, Math.round(hit.value || 0)) : 0;
}

/** SAN 上限 = 99 − 神话（最低 0） */
export function sanMaxOf(sheet: CocSheet): number {
  return Math.max(0, 99 - mythosValue(sheet));
}

/**
 * 信用评级就是技能表里的「信用评级」（任务 3 反馈）：
 * 两者必须同步，否则会出现「填了信用评级但职业点没扣」。
 * 老卡只有 `creditRating` 字段时，自动补一条技能。
 */
export function syncCreditRating(sheet: CocSheet): CocSheet {
  const skills = sheet.skills ?? [];
  const idx = skills.findIndex((s) => s.name === '信用评级');
  if (idx >= 0) {
    const value = Math.max(0, Math.min(99, Math.round(skills[idx].value || 0)));
    const nextSkills = skills.map((s, i) =>
      i === idx ? { ...s, value, occupation: s.occupation ?? true, paidWith: s.paidWith ?? 'occupation' } : s,
    );
    if (sheet.creditRating === value && nextSkills[idx].occupation === skills[idx].occupation) return sheet;
    return { ...sheet, skills: nextSkills, creditRating: value };
  }
  if (sheet.creditRating === undefined) return sheet;
  return {
    ...sheet,
    skills: [
      ...skills,
      { name: '信用评级', value: Math.max(0, sheet.creditRating), occupation: true, paidWith: 'occupation' },
    ],
  };
}

/**
 * 把 SAN 上限压到 99 − 神话，并把当前值夹到范围内。
 * 纯函数；建卡 / 继承 / 神话加点后调用。
 */
export function capSanMax(sheet: CocSheet): CocSheet {
  if (typeof sheet.san !== 'number' || typeof sheet.sanMax !== 'number') return sheet;
  const max = sanMaxOf(sheet);
  const nextSan = Math.min(sheet.san, max);
  if (sheet.sanMax === max && sheet.san === nextSan) return sheet;
  return { ...sheet, sanMax: max, san: nextSan };
}

/** 把资源也并进变量表，公式里可以引用 `hp` 这类当前值 */
export function formulaVars(sheet: CocSheet | undefined | null): Record<string, number> {
  const vars = attrVars(sheet);
  if (!sheet) return vars;
  for (const [k, v] of Object.entries(sheet)) {
    if (typeof v === 'number') vars[k] = v;
  }
  for (const [k, v] of Object.entries(sheet.resources ?? {})) vars[k] = v;
  return vars;
}

/* ------------------------------------------------------------------ */
/* 派生项                                                              */
/* ------------------------------------------------------------------ */

export interface DerivedValue {
  key: string;
  label: string;
  value: number | null;
  text: string;
  suffix?: string;
}

/**
 * 算派生展示项。
 *
 * 公式失败时 value 为 null、text 为「—」，不抛异常 ——
 * 规则书写错公式不该让整个面板打不开。
 */
export function computeDerived(sheet: CocSheet, defs: SheetDerivedDef[] | undefined): DerivedValue[] {
  if (!defs?.length) return [];
  const vars = formulaVars(sheet);
  return defs.map((d) => {
    // 表驱动的派生项（MOV/DB/Build）：公式语言表达不了查表与比较，交给 coc-derived
    if (d.kind) {
      const built = computeDerivedByKind(sheet, d.kind);
      return {
        key: d.key,
        label: d.label,
        value: built.value,
        text: built.value === null ? built.text : `${built.value}${d.suffix ?? ''}`,
        suffix: d.suffix,
      };
    }
    if (!d.formula) {
      return { key: d.key, label: d.label, value: null, text: '—', suffix: d.suffix };
    }
    const raw = evaluateFormula(d.formula, vars);
    const value = raw === null ? null : Math.round(raw);
    return {
      key: d.key,
      label: d.label,
      value,
      text: value === null ? '—' : `${value}${d.suffix ?? ''}`,
      suffix: d.suffix,
    };
  });
}

/** 内置派生算法。DB 是骰式（如 `1d4`），不是数字，所以 text 与 value 分开返回。 */
function computeDerivedByKind(
  sheet: CocSheet,
  kind: NonNullable<SheetDerivedDef['kind']>,
): { value: number | null; text: string } {
  const attrs = sheet.attributes ?? {};
  const str = typeof attrs.STR === 'number' ? attrs.STR : 0;
  const siz = typeof attrs.SIZ === 'number' ? attrs.SIZ : 0;
  const dex = typeof attrs.DEX === 'number' ? attrs.DEX : 0;
  switch (kind) {
    case 'move': {
      const v = moveRate(dex, siz, { age: sheet.age });
      return { value: v, text: String(v) };
    }
    case 'damageBonus': {
      const r = damageBonusOf(str, siz);
      return { value: null, text: r.damage };
    }
    case 'build': {
      const b = buildOf(str, siz);
      return { value: b, text: String(b) };
    }
    default:
      return { value: null, text: '—' };
  }
}

/** 按 schema 算某项属性的合法范围 */
export function attrRange(def: SheetAttributeDef): { min: number; max: number } {
  return { min: def.min ?? 1, max: def.max ?? 99 };
}

/** 按 schema 算某个资源的上限；没写公式返回 undefined */
export function computeResourceMax(sheet: CocSheet, def: SheetResourceDef): number | undefined {
  if (!def.maxFormula) return undefined;
  const v = evaluateFormula(def.maxFormula, formulaVars(sheet));
  if (v === null) return undefined;
  return Math.max(def.min ?? 0, Math.round(v));
}

/** 按 schema 算某个技能的基准值 */
export function computeSkillBase(sheet: CocSheet, def: SheetSkillDef): number {
  if (def.baseFormula) {
    const v = evaluateFormula(def.baseFormula, formulaVars(sheet));
    if (v !== null) return Math.round(v);
  }
  return def.default ?? 0;
}

/* ------------------------------------------------------------------ */
/* 点数制车卡（任务 3）                                                 */
/* ------------------------------------------------------------------ */

export interface SkillSpendSummary {
  /** 职业点预算；没有选职业 / 公式待定时为 0 */
  occupationBudget: number;
  /** 兴趣点预算 = INT × 2（官方规则，不是 ×0.8） */
  interestBudget: number;
  occupationSpent: number;
  interestSpent: number;
  /** 可用 − 已用；负数表示超支（不拦截） */
  occupationRemaining: number;
  interestRemaining: number;
  warnings: string[];
}

/** 兴趣点 = INT×2 */
export function interestPoints(int: number): number {
  const v = Number.isFinite(int) ? int : 0;
  return Math.max(0, Math.round(v * 2));
}

/**
 * 职业点 = 职业属性公式算出来的值（学生 EDU×4、演员 EDU×2+APP×2……）。
 *
 * 职业属性里带「或」时公式为 null，需要玩家先二选一（写进
 * `sheet.occupationAttrFormula`）。返回 null 表示「还需玩家确认」，
 * 不要在这里替玩家取 max —— 任务书明确要求「或」是玩家二选一。
 */
export function occupationPoints(
  occupation: { attrFormula: string | null } | null | undefined,
  sheet: CocSheet,
): number | null {
  if (!occupation) return null;
  const formula = sheet.occupationAttrFormula ?? occupation.attrFormula;
  if (!formula) return null;
  const v = evaluateFormula(formula, formulaVars(sheet));
  if (v === null) return null;
  return Math.max(0, Math.round(v));
}

/** 某技能的基准值（schema 里有定义就按公式算，没有就 0） */
export function skillBaseOf(sheet: CocSheet, schema: SheetSchema | undefined, name: string): number {
  const def = schema?.skills?.find((d) => d.label === name || d.key === name);
  return def ? computeSkillBase(sheet, def) : 0;
}

/**
 * 汇总技能点花费。
 *
 * 规则（用户明确要求）：
 *  - 允许混点（职业点/兴趣点混用）与超支，不抛错、不拦截；
 *  - 软上限：本职 80、兴趣 60，只给 warning；
 *  - 克苏鲁神话允许点，不受软上限提示；
 *  - 返回负数 remaining 表示超支。
 */
export function skillSpendSummary(
  sheet: CocSheet,
  schema: SheetSchema | undefined,
  occupation?: { attrFormula: string | null } | null,
): SkillSpendSummary {
  const occupationBudget = occupation ? occupationPoints(occupation, sheet) ?? 0 : 0;
  const interestBudget = interestPoints(sheet.attributes.INT ?? 0);
  let occupationSpent = 0;
  let interestSpent = 0;
  const warnings: string[] = [];

  for (const skill of sheet.skills ?? []) {
    const base = skillBaseOf(sheet, schema, skill.name);
    const delta = Math.max(0, Math.round((skill.value ?? 0) - base));
    if (delta <= 0) continue;
    const pool = skill.paidWith ?? (skill.occupation ? 'occupation' : 'interest');
    if (pool === 'occupation') occupationSpent += delta;
    else if (pool === 'interest') interestSpent += delta;
    // free：不占点数，也不提示上限

    if (pool !== 'free' && !skill.name.includes('克苏鲁神话')) {
      const cap = pool === 'occupation' ? 80 : 60;
      if ((skill.value ?? 0) > cap) {
        warnings.push(`${skill.name} 超过${pool === 'occupation' ? '本职' : '兴趣'}软上限 ${cap}（只提示，不阻止保存）`);
      }
    }
  }

  const occupationRemaining = occupationBudget - occupationSpent;
  const interestRemaining = interestBudget - interestSpent;
  if (occupationRemaining < 0) warnings.push(`职业点超支 ${-occupationRemaining} 点`);
  if (interestRemaining < 0) warnings.push(`兴趣点超支 ${-interestRemaining} 点`);

  return {
    occupationBudget,
    interestBudget,
    occupationSpent,
    interestSpent,
    occupationRemaining,
    interestRemaining,
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* 新建面板                                                            */
/* ------------------------------------------------------------------ */

/** 用 schema 的 roll 公式掷一组属性 */
export function rollAttributes(
  schema: SheetSchema,
  rng: () => number,
  overflow?: AttributeOverflowConfig,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const def of schema.attributes) {
    const { min, max } = attrRange(def);
    let value = def.default ?? Math.round((min + max) / 2);
    if (def.roll) {
      const r = evalDiceFormula(def.roll, out, rng);
      if (r.value !== undefined) value = r.value;
    }
    out[def.key] = Math.max(min, Math.min(max, Math.round(value)));
  }
  return overflow ? applyAttributeOverflow(out, rng, overflow) : out;
}

export interface AttributeOverflowConfig {
  /** 触发值：掷到这个数就追加骰（COC 是 90） */
  trigger: number;
  /** 追加骰的面数（COC 是 1d10） */
  die: number;
  /** 封顶值（99） */
  cap: number;
  /** 超出封顶的点数是否随机分给其它未满属性 */
  spillToOthers?: boolean;
}

/**
 * 属性触顶（任务 4）。
 *
 * 「掷出 90 → 追加 1d10，封顶 99；掷出 10 多出来的 1 点随机给其它属性」。
 * 纯函数、随机只走 rng，所以同 seed 可复现。
 * 所有属性都满了就丢弃溢出点，不抛错。
 */
export function applyAttributeOverflow(
  attributes: Record<string, number>,
  rng: () => number,
  config: AttributeOverflowConfig,
): Record<string, number> {
  const { trigger, die, cap, spillToOthers } = config;
  if (!Number.isFinite(trigger) || !Number.isFinite(die) || die <= 0) return { ...attributes };
  const out = { ...attributes };
  const keys = Object.keys(out);
  const spill: number[] = [];

  for (const key of keys) {
    if (out[key] !== trigger) continue;
    const extra = Math.floor(Math.max(0, Math.min(0.999999999, rng())) * die) + 1;
    const total = out[key] + extra;
    out[key] = Math.min(cap, total);
    spill.push(Math.max(0, total - cap));
  }

  if (!spillToOthers) return out;
  for (const source of spill) {
    if (!source) continue;
    for (let i = 0; i < source; i++) {
      // 只在未满的属性里挑，全部满了就丢弃 —— 不报错
      const candidates = keys.filter((k) => out[k] < cap);
      if (!candidates.length) return out;
      const pick = candidates[Math.floor(Math.max(0, Math.min(0.999999999, rng())) * candidates.length)];
      out[pick] = Math.min(cap, out[pick] + 1);
    }
  }
  return out;
}

/**
 * 按 schema 新建一份面板。
 *
 * 传了 rng 就按 `roll` 公式掷属性，否则用 default。
 * 资源上限按 `maxFormula` 从属性算出来。
 */
export function createSheetFromSchema(
  schema: SheetSchema,
  options: {
    seedRng?: () => number;
    rulePackId?: string;
    name?: string;
    age?: number;
    attributeOverflow?: AttributeOverflowConfig;
  } = {},
): CocSheet {
  const rolled = options.seedRng
    ? rollAttributes(schema, options.seedRng, options.attributeOverflow)
    : Object.fromEntries(
        schema.attributes.map((d) => [d.key, Math.max(d.min ?? 1, Math.min(d.max ?? 99, d.default ?? 50))]),
      );
  // 年龄补正必须在算资源上限之前：CON 掉了，HP 上限也要跟着掉
  const attributes = options.age !== undefined ? applyAgeToAttributes(rolled, options.age) : rolled;

  const sheet: CocSheet = {
    attributes,
    skills: [],
    // 先铺 0，下面按 schema 算
    hp: 0,
    hpMax: 0,
    mp: 0,
    mpMax: 0,
    san: 0,
    sanMax: 0,
    resources: {},
    conditions: [],
    items: [],
  };
  if (options.age !== undefined) sheet.age = Math.round(options.age);
  if (options.rulePackId) sheet.rulePackId = options.rulePackId;
  if (options.name) sheet.backstory = `${options.name}。`;

  // 资源：先算上限，再定当前值
  for (const def of schema.resources) {
    const max = computeResourceMax(sheet, def) ?? def.max ?? 0;
    let cur = max;
    if (def.initFormula) {
      const v = evaluateFormula(def.initFormula, formulaVars(sheet));
      if (v !== null) cur = Math.round(v);
    }
    const lo = def.min ?? 0;
    const hi = def.max ?? Number.MAX_SAFE_INTEGER;
    sheetFlattenSet(sheet, def.key, Math.max(lo, Math.min(hi, cur)));
    sheetFlattenSetMax(sheet, def.key, Math.max(lo, max));
  }

  // 技能
  if (schema.skills?.length) {
    sheet.skills = schema.skills.map((d) => ({ name: d.label || d.key, value: computeSkillBase(sheet, d) }));
  }

  // SAN 上限 = 99 − 神话（新卡神话 0，所以是 99）
  return capSanMax(sheet);
}

/** 内部：写资源值（就地改，只在构造时用） */
function sheetFlattenSet(sheet: CocSheet, key: string, value: number): void {
  if (FLAT_RESOURCES.has(key)) {
    (sheet as unknown as Record<string, number>)[key] = value;
  } else {
    sheet.resources = { ...(sheet.resources ?? {}), [key]: value };
  }
}

function sheetFlattenSetMax(sheet: CocSheet, key: string, value: number): void {
  if (FLAT_RESOURCES.has(key)) {
    const maxKey = key === 'luck' ? 'luckMax' : `${key}Max`;
    (sheet as unknown as Record<string, number>)[maxKey] = value;
  } else {
    sheet.resources = { ...(sheet.resources ?? {}), [`${key}Max`]: value };
  }
}

/* ------------------------------------------------------------------ */
/* 迁移                                                                */
/* ------------------------------------------------------------------ */

/**
 * 把旧面板迁移到新 schema。
 *
 * 三种情况：
 *  1. 键能对上（COC → COC）：属性直接沿用，上限按新公式重算
 *  2. 部分能对上（COC → D&D）：同名键沿用，对不上的键留在 attributes 里不动
 *  3. 完全对不上：全部保留，新键用 default 补齐
 *
 * **不删任何东西** —— 玩家可能在别的规则书里还要用。多出来的键前端不展示而已。
 */
export function migrateSheet(
  sheet: CocSheet,
  schema: SheetSchema,
  options: { rulePackId?: string; rng?: () => number } = {},
): CocSheet {
  const next: CocSheet = {
    ...sheet,
    attributes: { ...sheet.attributes },
    skills: sheet.skills.map((s) => ({ ...s })),
    resources: { ...(sheet.resources ?? {}) },
    conditions: [...sheet.conditions],
    items: [...sheet.items],
  };

  // 属性：缺的补上，有的不动
  for (const def of schema.attributes) {
    const { min, max } = attrRange(def);
    const cur = next.attributes[def.key];
    if (typeof cur !== 'number' || !Number.isFinite(cur)) {
      let value = def.default ?? Math.round((min + max) / 2);
      if (def.roll && options.rng) {
        const r = evalDiceFormula(def.roll, next.attributes, options.rng);
        if (r.value !== undefined) value = r.value;
      }
      next.attributes[def.key] = Math.max(min, Math.min(max, Math.round(value)));
    }
  }

  // 资源：上限按新公式重算，当前值等比例缩放（免得出现 120/10 这种）
  for (const def of schema.resources) {
    const newMax = computeResourceMax(next, def) ?? def.max;
    if (newMax === undefined) {
      // 没有上限概念（如 AC），缺就补 default
      const cur = resourceValue(next, def.key);
      if (cur === 0 && def.min !== 0) sheetFlattenSet(next, def.key, 10);
      continue;
    }
    const oldMax = resourceMax(next, def.key);
    const oldCur = resourceValue(next, def.key);
    const ratio = oldMax > 0 ? oldCur / oldMax : 1;
    sheetFlattenSetMax(next, def.key, newMax);
    sheetFlattenSet(next, def.key, Math.max(0, Math.min(newMax, Math.round(newMax * ratio))));
  }

  // 技能：schema 里有、面板里没有的补上；已有的保留原值
  if (schema.skills?.length) {
    const have = new Set(next.skills.map((s) => s.name));
    for (const def of schema.skills) {
      const label = def.label || def.key;
      if (have.has(label) || have.has(def.key)) continue;
      next.skills.push({ name: label, value: computeSkillBase(next, def) });
    }
  }

  if (options.rulePackId) next.rulePackId = options.rulePackId;
  return capSanMax(next);
}

/**
 * 按 schema 规范化旧面板（补齐缺省字段）。
 *
 * 老存档的 `attributes` 只有 COC 那几个键，`resources` 根本没有。
 * 读盘时过一遍这个函数，后面就可以安全地用 resourceValue() 取值。
 */
export function normalizeSheet(sheet: CocSheet | undefined | null): CocSheet | undefined {
  if (!sheet) return undefined;
  const out: CocSheet = {
    ...sheet,
    attributes: { ...(sheet.attributes ?? {}) },
    skills: Array.isArray(sheet.skills) ? sheet.skills.map((s) => ({ ...s })) : [],
    resources: { ...(sheet.resources ?? {}) },
    conditions: Array.isArray(sheet.conditions) ? [...sheet.conditions] : [],
    items: Array.isArray(sheet.items) ? [...sheet.items] : [],
  };
  // 老存档没有 luck 时回落到 LUCK 属性
  if (typeof out.hp !== 'number') out.hp = 0;
  if (typeof out.hpMax !== 'number') out.hpMax = 0;
  if (typeof out.mp !== 'number') out.mp = 0;
  if (typeof out.mpMax !== 'number') out.mpMax = 0;
  if (typeof out.san !== 'number') out.san = 0;
  if (typeof out.sanMax !== 'number') out.sanMax = 0;
  if (out.luck === undefined) out.luck = out.attributes.LUCK;
  if (out.luckMax === undefined) out.luckMax = out.attributes.LUCK;
  return capSanMax(syncCreditRating(out));
}

/** 面板是否「能用」：至少要有一个属性或一个资源 */
export function sheetIsUsable(sheet: CocSheet | undefined | null): boolean {
  if (!sheet) return false;
  return Object.keys(sheet.attributes ?? {}).length > 0 || (sheet.skills?.length ?? 0) > 0;
}

/** 兼容：把 "3d6*5" 这类公式展开成掷好的数字串，供展示 */
export function describeRoll(expr: string, rng: () => number): string {
  return expandDice(expr, rng);
}
