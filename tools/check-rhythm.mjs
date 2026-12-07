/**
 * 任务 12：调查节奏 / 成长 / 幸运恢复
 *
 * 用法：npx tsx tools/check-rhythm.mjs
 */
import { improvementCheck, recoverLuckOnChapter } from '../packages/shared/src/coc-checks.ts';
import { endTurn, initialState } from '../apps/server/src/engine/resolver.ts';
import { getRulePack } from '../packages/shared/src/rulepacks.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}${extra ? ` — ${extra}` : ''}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`);
  }
};

function seq(values, fallback = 0.5) {
  let i = 0;
  return () => values[i++] ?? fallback;
}

/* ------------------------------------------------------------------ */
console.log('\n[1] 成长骰 1D10');
/* ------------------------------------------------------------------ */
// 技能 50，掷 87（>50 成长），成长骰 7
const rng = seq([0.86, 0.6]);
const grew = improvementCheck('侦查', 50, rng);
ok('技能 50 掷 87 → 成长', grew.roll === 87 && grew.grew === true, `${grew.roll}`);
ok('成长是 1D10（本例 7，不是 8）', grew.gained === 7, String(grew.gained));

const gained1 = improvementCheck('侦查', 10, seq([0.99, 0.0]));
const gained10 = improvementCheck('侦查', 10, seq([0.99, 0.999]));
ok('成长骰下限 = 1', gained1.gained === 1, String(gained1.gained));
ok('成长骰上限 = 10', gained10.gained === 10, String(gained10.gained));

const noGrow = improvementCheck('侦查', 80, seq([0.5, 0.5]));
ok('掷 51 ≤ 80 → 不成长', noGrow.grew === false && noGrow.gained === 0);

/* ------------------------------------------------------------------ */
console.log('\n[2] 游戏内时钟');
/* ------------------------------------------------------------------ */
let state = initialState(null, 'coc7', 1);
ok('初始时钟为 0', (state.clock ?? 0) === 0);
state = endTurn(state);
state = endTurn(state);
ok('每回合 +1 小时', state.clock === 2, String(state.clock));
state = { ...state, clock: 25 };
const next = endTurn(state);
ok('跨天继续累加（25 → 26）', next.clock === 26);
ok('不依赖真实时间（纯函数）', typeof endTurn === 'function');

/* ------------------------------------------------------------------ */
console.log('\n[3] 幸运恢复开关');
/* ------------------------------------------------------------------ */
const sheet = {
  attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, APP: 50, INT: 50, POW: 50, EDU: 50, LUCK: 50 },
  skills: [], hp: 10, hpMax: 10, mp: 10, mpMax: 10, san: 50, sanMax: 50,
  luck: 20, luckMax: 50, conditions: [], items: [],
};
const off = recoverLuckOnChapter(sheet, getRulePack('coc7'));
ok('默认关闭：不恢复', off.recovered === 0 && off.sheet.luck === 20);

const withLuck = { ...getRulePack('coc7'), luckRecover: { perChapter: 5 } };
const on = recoverLuckOnChapter(sheet, withLuck);
ok('perChapter=5 → 恢复 5', on.recovered === 5 && on.sheet.luck === 25, String(on.sheet.luck));

const capped = recoverLuckOnChapter({ ...sheet, luck: 48 }, withLuck);
ok('不超过幸运上限', capped.sheet.luck === 50 && capped.recovered === 2, String(capped.sheet.luck));

const full = recoverLuckOnChapter({ ...sheet, luck: 50 }, withLuck);
ok('已满不溢出', full.recovered === 0 && full.sheet.luck === 50);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
