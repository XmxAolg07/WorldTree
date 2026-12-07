/**
 * 世界树 · COC 7 版派生值（年龄补正 / 伤害加值 DB / Build / 移动力 MOV）
 *
 * 这些是**只依赖属性、不掷骰**的纯函数，所以放在 shared：
 * 后端判定与前端展示用同一份实现，不会出现「面板显示 8、引擎按 7 算」。
 *
 * 设计取舍：
 *  - 年龄补正只在**建卡时应用一次**（`sheet.age` 记号），不做「改年龄自动反算」——
 *    因为反算需要保存建卡时的原始属性，而旧存档没有这份数据。
 *    改年龄的正确做法是重新随机生成，或在编辑页手动改。
 *  - 属性一律 clamp 到 1..99（COC 的硬上限）。
 *  - DB 表按官方 7 版，从 -2 一直延伸：205+/285+/365+ 这些大体型档位
 *    旧实现只到 2d6，巨型生物没法算。
 */

import type { CocSheet } from './types.js';
import { COC_DATA, type CocArmor, type CocWeapon } from './coc-data.js';

/** COC 属性的合法范围 */
export const COC_ATTR_MIN = 1;
export const COC_ATTR_MAX = 99;

export function clampAttr(v: number): number {
  if (!Number.isFinite(v)) return COC_ATTR_MIN;
  return Math.max(COC_ATTR_MIN, Math.min(COC_ATTR_MAX, Math.round(v)));
}

/* ------------------------------------------------------------------ */
/* 年龄补正                                                            */
/* ------------------------------------------------------------------ */

export interface AgeAdjustment {
  /** 年龄段下界（含） */
  from: number;
  /** 年龄段上界（含）；undefined 表示无上界 */
  to?: number;
  /** 标准展示名，如 '40 多岁' */
  label: string;
  /** STR / CON / DEX / APP 的增减 */
  attrDelta: number;
  /** EDU 的增减（官方按档 +5，即与 attrDelta 的绝对值相同） */
  eduDelta: number;
  /** MOV 的减值（正数表示扣几点） */
  movePenalty: number;
}

/**
 * 官方年龄补正表（COC 7 版）。
 *
 * 40s：STR/CON/DEX/APP −5，EDU +5，MOV −1
 * 50s：−10 / +10 / −2 …… 80s：−25 / +25 / −5
 * 20–39 岁不补正。25 岁以下是「青少年」规则（另掷幸运），本平台不自动处理，
 * 需要时由 KP 手动调整。
 */
export const AGE_ADJUSTMENTS: AgeAdjustment[] = [
  { from: 0, to: 39, label: '青年', attrDelta: 0, eduDelta: 0, movePenalty: 0 },
  { from: 40, to: 49, label: '40 多岁', attrDelta: -5, eduDelta: 5, movePenalty: 1 },
  { from: 50, to: 59, label: '50 多岁', attrDelta: -10, eduDelta: 10, movePenalty: 2 },
  { from: 60, to: 69, label: '60 多岁', attrDelta: -15, eduDelta: 15, movePenalty: 3 },
  { from: 70, to: 79, label: '70 多岁', attrDelta: -20, eduDelta: 20, movePenalty: 4 },
  { from: 80, to: undefined, label: '80 岁以上', attrDelta: -25, eduDelta: 25, movePenalty: 5 },
];

/** 查年龄落在哪一档；年龄非法时按青年处理（不抛错，建卡不该因为年龄报错中断） */
export function ageAdjustments(age: number): AgeAdjustment {
  const a = Number.isFinite(age) ? Math.max(0, Math.round(age)) : 0;
  return (
    AGE_ADJUSTMENTS.find((b) => a >= b.from && (b.to === undefined || a <= b.to)) ??
    AGE_ADJUSTMENTS[0]
  );
}

/**
 * 把年龄补正应用到一份属性表上（纯函数，不改入参）。
 *
 * 只动 STR / CON / DEX / APP 与 EDU —— 官方表就是这么定的；
 * INT / POW / SIZ / LUCK 不随年龄变化。
 */
export function applyAgeToAttributes(
  attributes: Record<string, number>,
  age: number,
): Record<string, number> {
  const adj = ageAdjustments(age);
  const out = { ...attributes };
  if (adj.attrDelta === 0 && adj.eduDelta === 0) return out;
  for (const key of ['STR', 'CON', 'DEX', 'APP'] as const) {
    if (typeof out[key] === 'number') out[key] = clampAttr(out[key] + adj.attrDelta);
  }
  if (typeof out.EDU === 'number') out.EDU = clampAttr(out.EDU + adj.eduDelta);
  return out;
}

/**
 * 给一份面板应用年龄补正，并记下 `age` 作为「已经算过」的记号。
 *
 * 同一个年龄重复调用不会叠加（`sheet.age` 相等时原样返回）；
 * 换年龄时会**先撤销旧档位的补正、再套新档位**，所以编辑页把 45 改成 55
 * 得到的是 55 岁的结果，而不是两次补正叠加。
 *
 * 注意：撤销依赖「加减互逆」。属性被 clamp 到 1/99 时（例如 3 点属性吃 −5
 * 变成 1，再撤销只能加回 5 而不是 3）会有边界误差 —— 这是可接受的，
 * 因为 COC 属性本来就不会低到那个区间，且建卡时应先定年龄再微调。
 */
export function applyAgeToSheet(sheet: CocSheet, age: number): CocSheet {
  const a = Number.isFinite(age) ? Math.max(0, Math.round(age)) : 0;
  if (sheet.age === a) return sheet;
  let attributes = { ...sheet.attributes };
  if (sheet.age !== undefined) attributes = removeAgeFromAttributes(attributes, sheet.age);
  attributes = applyAgeToAttributes(attributes, a);
  return { ...sheet, attributes, age: a };
}

/** 撤销某一档年龄补正（加减互逆，仅用于「改年龄」时先还原） */
export function removeAgeFromAttributes(
  attributes: Record<string, number>,
  age: number,
): Record<string, number> {
  const adj = ageAdjustments(age);
  const out = { ...attributes };
  if (adj.attrDelta === 0 && adj.eduDelta === 0) return out;
  for (const key of ['STR', 'CON', 'DEX', 'APP'] as const) {
    if (typeof out[key] === 'number') out[key] = clampAttr(out[key] - adj.attrDelta);
  }
  if (typeof out.EDU === 'number') out.EDU = clampAttr(out.EDU - adj.eduDelta);
  return out;
}

/* ------------------------------------------------------------------ */
/* 伤害加值 / Build                                                     */
/* ------------------------------------------------------------------ */

export interface DamageBonusRow {
  /** STR+SIZ 下界（含） */
  min: number;
  /** 上界（含）；undefined 表示无上界 */
  max?: number;
  /** 伤害加值表达式，如 '1d4' / '-2' / '0' */
  damage: string;
  /** Build 值 */
  build: number;
}

/**
 * 官方 DB / Build 表。
 *
 * 前六档是 -2 / -1 / 0 / 1d4 / 1d6 / 2d6，之后每 80 点再加 1d6、Build +1：
 * 205–284 → 2d6(Build 3)、285–364 → 3d6(Build 4)、365–444 → 4d6(Build 5)……
 * 旧实现停在 2d6，巨型存在只能按 2d6 打，等于把体型优势抹掉了。
 */
export const DAMAGE_BONUS_TABLE: DamageBonusRow[] = [
  { min: 0, max: 64, damage: '-2', build: -2 },
  { min: 65, max: 84, damage: '-1', build: -1 },
  { min: 85, max: 124, damage: '0', build: 0 },
  { min: 125, max: 164, damage: '1d4', build: 1 },
  { min: 165, max: 204, damage: '1d6', build: 2 },
  { min: 205, max: 284, damage: '2d6', build: 3 },
  { min: 285, max: 364, damage: '3d6', build: 4 },
  { min: 365, max: 444, damage: '4d6', build: 5 },
  { min: 445, max: 524, damage: '5d6', build: 6 },
  { min: 525, max: 604, damage: '6d6', build: 7 },
  { min: 605, max: 684, damage: '7d6', build: 8 },
  { min: 685, max: 764, damage: '8d6', build: 9 },
  { min: 765, max: 844, damage: '9d6', build: 10 },
];

/**
 * 查 STR+SIZ 对应的 DB 与 Build。
 *
 * 超出表尾（>844）时按「每再多 80 点 +1d6 / Build +1」外推，
 * 保证 1000 点体型也有确定结果，而不是回落成最后一行。
 */
export function damageBonusOf(str: number, siz: number): {
  total: number;
  damage: string;
  build: number;
} {
  const total = Math.max(0, Math.round((Number.isFinite(str) ? str : 0) + (Number.isFinite(siz) ? siz : 0)));
  const row = DAMAGE_BONUS_TABLE.find((r) => total >= r.min && (r.max === undefined || total <= r.max));
  if (row) return { total, damage: row.damage, build: row.build };

  const last = DAMAGE_BONUS_TABLE[DAMAGE_BONUS_TABLE.length - 1];
  // 表尾一行覆盖 765–844（9d6）；再往上每 80 点一档
  const extraSteps = Math.floor((total - last.min) / 80);
  const dice = 9 + extraSteps;
  return { total, damage: `${dice}d6`, build: 9 + extraSteps };
}

/** 只要 DB 表达式（兼容旧接口） */
export function damageBonusExpr(str: number, siz: number): string {
  return damageBonusOf(str, siz).damage;
}

/** 只要 Build */
export function buildOf(str: number, siz: number): number {
  return damageBonusOf(str, siz).build;
}

/* ------------------------------------------------------------------ */
/* 移动力 MOV                                                          */
/* ------------------------------------------------------------------ */

export interface MoveRateOptions {
  /** 年龄；用于扣 MOV（40s −1 … 80s −5） */
  age?: number;
  /** 负重 / 护甲带来的额外减值（正数） */
  armorPenalty?: number;
}

/**
 * MOV = DEX<SIZ ? 7 : DEX==SIZ ? 8 : 9，再减年龄与护甲，最低 0。
 *
 * 旧实现是一条恒等 8 的占位公式（`floor((DEX+SIZ)/2) > 0 ? 8 : 8`），
 * 导致敏捷高的人和笨重的人跑得一样快。
 */
export function moveRate(dex: number, siz: number, options: MoveRateOptions = {}): number {
  const d = Number.isFinite(dex) ? dex : 0;
  const s = Number.isFinite(siz) ? siz : 0;
  const base = d < s ? 7 : d > s ? 9 : 8;
  const agePenalty = options.age ? ageAdjustments(options.age).movePenalty : 0;
  const armor = Math.max(0, Math.round(options.armorPenalty ?? 0));
  return Math.max(0, base - agePenalty - armor);
}

/* ------------------------------------------------------------------ */
/* 装备（任务 9）：按名字查静态表，供引擎与提示词使用                     */
/* ------------------------------------------------------------------ */

/** 名字查武器（先精确、再包含，容忍「老左轮」这类简称） */
export function findWeapon(name: string): CocWeapon | undefined {
  const n = (name ?? '').trim();
  if (!n) return undefined;
  return (
    COC_DATA.weapons.find((w) => w.name === n) ??
    COC_DATA.weapons.find((w) => w.name.includes(n) || n.includes(w.name))
  );
}

/** 名字查护甲 */
export function findArmor(name: string): CocArmor | undefined {
  const n = (name ?? '').trim();
  if (!n) return undefined;
  return (
    COC_DATA.armor.find((a) => a.name === n) ??
    COC_DATA.armor.find((a) => a.name.includes(n) || n.includes(a.name))
  );
}

export interface WeaponProfile {
  name: string;
  skill: string;
  damage: string;
  range: string;
  /** 故障值；'——' / 空 表示不判故障 */
  malfunction?: number;
  /** 是否贯穿 */
  impale: boolean;
}

/** 把静态武器行转成引擎能用的配置（数值解析失败就当成没有该属性） */
export function weaponProfile(name: string): WeaponProfile | null {
  const w = findWeapon(name);
  if (!w) return null;
  const mal = /^\s*(\d+)\s*$/.exec(w.malfunction);
  return {
    name: w.name,
    skill: w.skill || '格斗',
    damage: w.damage,
    range: w.range,
    malfunction: mal ? Number(mal[1]) : undefined,
    impale: /√/.test(w.impale),
  };
}

/** 护甲值（"视情况"/"——" 按 0 处理） */
export function armorValue(name: string): number {
  const a = findArmor(name);
  if (!a) return 0;
  const m = /^\s*(\d+)/.exec(a.protection);
  return m ? Number(m[1]) : 0;
}

/* ------------------------------------------------------------------ */
/* 信用评级 → 资产（任务 9）                                             */
/* ------------------------------------------------------------------ */

export type AssetEra = '1920s' | 'modern';

/** 把 "CR × 2" / "5万" / "没有" 这类写法折成数字（credit 为信用评级） */
export function evalAssetAmount(expr: string, credit: number): number {
  const s = String(expr ?? '').trim();
  if (!s || s === '没有' || s === '——' || s === 'N/A') return 0;
  const unit = (u?: string): number => (u === '万' ? 1e4 : u === '亿' ? 1e8 : 1);
  const cr = /CR\s*[×xX*]\s*([\d.]+)\s*(万|亿)?/.exec(s);
  if (cr) {
    const n = Number(cr[1]);
    return Number.isFinite(n) ? Math.round(credit * n * unit(cr[2])) : 0;
  }
  const num = /([\d.]+)\s*(万|亿)?/.exec(s);
  if (num) {
    const n = Number(num[1]);
    return Number.isFinite(n) ? Math.round(n * unit(num[2])) : 0;
  }
  return 0;
}

export interface AssetBreakdown {
  era: AssetEra;
  level: string;
  creditMin: number;
  creditMax: number;
  /** 现金 */
  cash: number;
  /** 其他资产 */
  otherAssets: number;
  /** 消费水平（每月可支配） */
  spending: number;
  cashText: string;
  otherAssetsText: string;
  spendingText: string;
}

/**
 * 信用评级 → 生活水平与资产。
 *
 * 表来自参考卡的「资产及物价参考」：1920s 美国与「现代 美国」两张。
 * 信誉 30 按 1920s：标准（10-49），现金 CR×2 = 60，其他资产 CR×50 = 1500。
 */
export function creditToAssets(credit: number, era: AssetEra = '1920s'): AssetBreakdown | null {
  const cr = Number.isFinite(credit) ? Math.max(0, Math.min(99, Math.round(credit))) : 0;
  const table = COC_DATA.assets.find((t) => (era === '1920s' ? t.title.includes('1920') : t.title.includes('现代')));
  if (!table) return null;
  const tier =
    table.tiers.find((t) => t.creditMin !== null && cr >= t.creditMin && cr <= (t.creditMax ?? t.creditMin)) ??
    table.tiers[table.tiers.length - 1];
  if (!tier) return null;
  return {
    era,
    level: tier.level,
    creditMin: tier.creditMin ?? 0,
    creditMax: tier.creditMax ?? 99,
    cash: evalAssetAmount(tier.cash, cr),
    otherAssets: evalAssetAmount(tier.otherAssets, cr),
    spending: evalAssetAmount(tier.spending, cr),
    cashText: tier.cash,
    otherAssetsText: tier.otherAssets,
    spendingText: tier.spending,
  };
}
