/**
 * 世界树 · COC 7 版法术（任务 11）
 *
 * 数据是静态常量（没有对应的 xlsx 工作表），机制：
 *  - 施法者必须有足够的克苏鲁神话技能；
 *  - 扣 MP 与 SAN；
 *  - SAN 损失复用任务 6 的疯狂链（当日累计 → 不定性疯狂；单次 ≥5 → 发作）；
 *  - 提示词只注入「已学法术」（`CocSheet.spells`），不把法术表整个塞进去。
 */

import { COC_MADNESS } from './coc-data.js';
import { mythosValue, resourceValue, withResource } from './sheet.js';
import type { CocSheet, SessionState, SanityState } from './types.js';

export interface Spell {
  id: string;
  name: string;
  /** 需要的克苏鲁神话技能下限 */
  mythos: number;
  cost: {
    mp: number;
    /** SAN 代价：数字或骰式（如 '1d6'） */
    san: number | string;
  };
  castTime: string;
  range: string;
  duration: string;
  description: string;
}

/** 精选的法术表（够跑团用；要加更多就继续往这里补） */
export const COC_SPELLS: Spell[] = [
  {
    id: 'cloud-memory',
    name: '记忆模糊术',
    mythos: 0,
    cost: { mp: 2, san: 0 },
    castTime: '1 分钟',
    range: '接触',
    duration: '瞬间',
    description: '让目标忘掉最近几分钟的记忆。适合收尾、灭口与善后。',
  },
  {
    id: 'levitate',
    name: '悬浮术',
    mythos: 10,
    cost: { mp: 6, san: 0 },
    castTime: '1 轮',
    range: '自身',
    duration: '1D6 轮',
    description: '施法者缓缓升空，可垂直移动。风声会变得异常安静。',
  },
  {
    id: 'implant-fear',
    name: '恐惧植入术',
    mythos: 10,
    cost: { mp: 5, san: 2 },
    castTime: '1 轮',
    range: '10 码',
    duration: '1D6 轮',
    description: '把一段不属于目标的记忆塞进他的脑子，让他对某样东西产生恐惧。',
  },
  {
    id: 'elder-sign',
    name: '旧印',
    mythos: 20,
    cost: { mp: 10, san: '1d3' },
    castTime: '1 分钟',
    range: '接触',
    duration: '永久',
    description: '刻下一个让神话生物退避的符号。刻印者会短暂地「听见」它。',
  },
  {
    id: 'summon-bind',
    name: '召唤/束缚术',
    mythos: 20,
    cost: { mp: 10, san: '1d4' },
    castTime: '1 小时',
    range: '仪式',
    duration: '直到仪式结束',
    description: '在仪式圈里呼唤某类存在，并用意志与它角力。失败时来的东西不听话。',
  },
  {
    id: 'wither',
    name: '枯萎术',
    mythos: 20,
    cost: { mp: 8, san: '1d4' },
    castTime: '1 轮',
    range: '接触',
    duration: '瞬间',
    description: '目标的血肉迅速干瘪。施法者的手会先一步变成灰白色。',
  },
  {
    id: 'petrify',
    name: '石化术',
    mythos: 20,
    cost: { mp: 10, san: '1d6' },
    castTime: '1 轮',
    range: '10 码',
    duration: '永久',
    description: '把活物变成石头。近距离看，石像的表情往往还活着。',
  },
  {
    id: 'dominate',
    name: '支配术',
    mythos: 30,
    cost: { mp: 10, san: 1 },
    castTime: '1 轮',
    range: '10 码',
    duration: '1D6 轮',
    description: '强行夺取目标的行动权。被支配的人事后只记得一阵耳鸣。',
  },
  {
    id: 'vampiric-touch',
    name: '吸血鬼之触',
    mythos: 30,
    cost: { mp: 15, san: '1d6' },
    castTime: '1 轮',
    range: '接触',
    duration: '瞬间',
    description: '吸取目标的生机补自己的伤。伤口不会流血，只会发冷。',
  },
  {
    id: 'mind-transfer',
    name: '精神转移',
    mythos: 40,
    cost: { mp: 20, san: '1d10' },
    castTime: '1 小时',
    range: '接触',
    duration: '永久',
    description: '把自己的意识换进另一具身体。旧身体从此只是一件脱下的衣服。',
  },
  {
    id: 'gate',
    name: '异界之门',
    mythos: 50,
    cost: { mp: 20, san: '1d8' },
    castTime: '1 小时',
    range: '10 码',
    duration: '1D6 轮',
    description: '在原地开一道不属于这个世界的门。门后传来的风带着咸味和低语。',
  },
];

export function getSpell(idOrName: string): Spell | undefined {
  const key = (idOrName ?? '').trim().toLowerCase();
  return COC_SPELLS.find((s) => s.id.toLowerCase() === key || s.name === key || s.name === idOrName);
}

/** 已学法术（按 `sheet.spells` 的 id 过滤；老卡没有就是空数组） */
export function learnedSpells(sheet: CocSheet | undefined | null): Spell[] {
  if (!sheet?.spells?.length) return [];
  return sheet.spells.map((id) => getSpell(id)).filter((s): s is Spell => !!s);
}

export interface SpellCastResult {
  ok: boolean;
  /** 失败原因（神话不足 / MP 不足 / 没有面板） */
  reason?: string;
  state: SessionState;
  spell: Spell;
  /** 实际扣除 */
  mpSpent: number;
  sanSpent: number;
  /** 是否触发临时疯狂发作 */
  bout?: string;
  /** 是否触发不定性疯狂 */
  indefinite?: boolean;
  detail: string;
}

function rollExpression(expr: string | number, rng: () => number): number {
  if (typeof expr === 'number') return Math.max(0, Math.round(expr));
  const s = String(expr).trim();
  if (/^\d+$/.test(s)) return Number(s);
  const m = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(s);
  if (!m) return 0;
  const count = m[1] ? Number(m[1]) : 1;
  const faces = Number(m[2]);
  const mod = m[3] ? Number(m[3]) : 0;
  let total = 0;
  for (let i = 0; i < count; i++) total += Math.floor(Math.max(0, Math.min(0.999999, rng())) * faces) + 1;
  return Math.max(0, total + mod);
}

const EMPTY_SANITY: SanityState = { todayLoss: 0, dayKey: 0, bouts: [], phobias: [], manias: [] };

/**
 * 施法。纯函数：随机只走 rng，同 seed 可复现。
 * 神话不足 / MP 不足时返回 ok=false 且不改状态。
 */
export function castSpell(state: SessionState, spell: Spell, rng: () => number): SpellCastResult {
  const sheet = state.sheet;
  if (!sheet) {
    return { ok: false, reason: '没有角色面板，无法施法', state, spell, mpSpent: 0, sanSpent: 0, detail: '没有面板' };
  }
  const mythos = mythosValue(sheet);
  if (mythos < spell.mythos) {
    return {
      ok: false,
      reason: `克苏鲁神话不足：需要 ${spell.mythos}，当前 ${mythos}`,
      state,
      spell,
      mpSpent: 0,
      sanSpent: 0,
      detail: '神话知识不足，咒语在舌尖散成了无意义的音节',
    };
  }
  const mp = resourceValue(sheet, 'mp');
  if (mp < spell.cost.mp) {
    return {
      ok: false,
      reason: `MP 不足：需要 ${spell.cost.mp}，当前 ${mp}`,
      state,
      spell,
      mpSpent: 0,
      sanSpent: 0,
      detail: '魔法能量不够，仪式没能启动',
    };
  }

  const sanCost = rollExpression(spell.cost.san, rng);
  const sanBefore = resourceValue(sheet, 'san');
  const sanAfter = Math.max(0, sanBefore - sanCost);
  const sanMax = Math.max(0, 99 - mythos);

  // 复用任务 6 的疯狂链
  const prev = state.sanity ?? EMPTY_SANITY;
  const todayLoss = prev.todayLoss + sanCost;
  const threshold = Math.max(1, Math.ceil(Math.max(1, sanBefore) / 5));
  let bout: string | undefined;
  let indefinite = !!prev.indefinite;
  if (sanCost >= 5 && COC_MADNESS.immediate.length) {
    bout = COC_MADNESS.immediate[Math.floor(Math.max(0, Math.min(0.999999, rng())) * COC_MADNESS.immediate.length)];
  }
  if (todayLoss >= threshold) indefinite = true;

  const sanity: SanityState = {
    ...prev,
    todayLoss,
    indefinite: indefinite || undefined,
    bouts: [...prev.bouts, ...(bout ? [bout] : [])].slice(-20),
  };

  let nextSheet = withResource(sheet, 'mp', mp - spell.cost.mp);
  nextSheet = withResource(nextSheet, 'san', sanAfter);
  nextSheet = { ...nextSheet, sanMax };
  const conditions = [...nextSheet.conditions];
  if (bout) conditions.push(`临时疯狂：${bout}`);
  if (indefinite) conditions.push('不定性疯狂');
  nextSheet = { ...nextSheet, conditions: [...new Set(conditions)] };

  const nextState: SessionState = { ...state, sheet: nextSheet, sanity };

  return {
    ok: true,
    state: nextState,
    spell,
    mpSpent: spell.cost.mp,
    sanSpent: sanCost,
    bout,
    indefinite,
    detail:
      `施放「${spell.name}」：MP −${spell.cost.mp}，SAN −${sanCost}` +
      (bout ? `，疯狂发作：${bout}` : '') +
      (indefinite ? '，不定性疯狂' : ''),
  };
}
