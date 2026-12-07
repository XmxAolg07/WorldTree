/**
 * 任务 11：法术与神话
 *
 * 用法：npx tsx tools/check-spells.mjs
 */
import { COC_SPELLS, castSpell, getSpell, learnedSpells } from '../packages/shared/src/coc-spells.ts';
import { makeRng } from '../packages/shared/src/protocol.ts';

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

function stateWith({ mythos = 0, mp = 20, san = 60, spells = [] } = {}) {
  return {
    vars: {}, flags: [], scene: '',
    events: { fired: [], cooldowns: {}, counters: {}, turns: 0 },
    rulePackId: 'coc7', seed: 1,
    sheet: {
      attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, APP: 50, INT: 50, POW: 50, EDU: 50, LUCK: 50 },
      skills: [{ name: '克苏鲁神话', value: mythos }, { name: '侦查', value: 50 }],
      hp: 10, hpMax: 10, mp, mpMax: 20, san, sanMax: 99,
      conditions: [], items: [], spells,
    },
  };
}

/* ------------------------------------------------------------------ */
console.log('\n[1] 法术数据');
/* ------------------------------------------------------------------ */
ok('法术表非空', COC_SPELLS.length >= 8, String(COC_SPELLS.length));
const petrify = getSpell('石化术');
ok('按名字查法术', !!petrify && petrify.mythos === 20);
ok('按 id 查法术', getSpell('petrify')?.name === '石化术');
ok('已学法术按 id 过滤', learnedSpells(stateWith({ spells: ['petrify', 'unknown'] }).sheet).length === 1);

/* ------------------------------------------------------------------ */
console.log('\n[2] 神话不足拒绝');
/* ------------------------------------------------------------------ */
const low = castSpell(stateWith({ mythos: 5, spells: ['petrify'] }), petrify, makeRng(1));
ok('神话 5 < 需求 20 → 拒绝', low.ok === false && /神话不足/.test(low.reason ?? ''), low.reason);
ok('拒绝时不扣值', low.mpSpent === 0 && low.sanSpent === 0);

const noMp = castSpell(stateWith({ mythos: 30, mp: 2 }), petrify, makeRng(1));
ok('MP 不足 → 拒绝', noMp.ok === false && /MP 不足/.test(noMp.reason ?? ''), noMp.reason);

/* ------------------------------------------------------------------ */
console.log('\n[3] 施法扣值');
/* ------------------------------------------------------------------ */
const state = stateWith({ mythos: 30, mp: 20, san: 60 });
const cast = castSpell(state, petrify, makeRng(3));
ok('施法成功', cast.ok === true);
ok('MP 扣 10', cast.mpSpent === 10 && cast.state.sheet.mp === 10, String(cast.state.sheet.mp));
ok('SAN 扣 1D6', cast.sanSpent >= 1 && cast.sanSpent <= 6 && cast.state.sheet.san === 60 - cast.sanSpent,
  `${cast.sanSpent} → ${cast.state.sheet.san}`);
ok('写回 sanity.todayLoss', cast.state.sanity?.todayLoss === cast.sanSpent, String(cast.state.sanity?.todayLoss));
ok('SAN 上限 = 99−神话 = 69', cast.state.sheet.sanMax === 69, String(cast.state.sheet.sanMax));

/* ------------------------------------------------------------------ */
console.log('\n[4] 施法触发疯狂链');
/* ------------------------------------------------------------------ */
const bigSan = COC_SPELLS.find((s) => s.id === 'mind-transfer'); // 1d10 SAN
const crazy = castSpell(stateWith({ mythos: 50, mp: 20, san: 40 }), bigSan, makeRng(999));
ok('大额 SAN 损失可能触发发作', !!crazy.bout, crazy.bout?.slice(0, 16));
ok('发作写进 conditions', crazy.state.sheet.conditions.some((c) => c.startsWith('临时疯狂')));

// 累计到 1/5 时不定性疯狂：SAN 20 → 阈值 4；先施放旧印（1d3）多次
let acc = stateWith({ mythos: 30, mp: 60, san: 20 });
const sign = getSpell('elder-sign');
for (let i = 0; i < 6 && !acc.sanity?.indefinite; i++) {
  const r = castSpell(acc, sign, makeRng(100 + i));
  if (r.ok) acc = r.state;
}
ok('当日累计触发不定性疯狂', acc.sanity?.indefinite === true, `todayLoss=${acc.sanity?.todayLoss}`);

/* ------------------------------------------------------------------ */
console.log('\n[5] 可复现');
/* ------------------------------------------------------------------ */
const r1 = castSpell(stateWith({ mythos: 30 }), petrify, makeRng(77));
const r2 = castSpell(stateWith({ mythos: 30 }), petrify, makeRng(77));
ok('同 seed 施法结果一致', r1.sanSpent === r2.sanSpent && JSON.stringify(r1.state.sheet) === JSON.stringify(r2.state.sheet));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
