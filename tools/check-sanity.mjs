/**
 * 任务 6：理智与疯狂体系（不定性疯狂 / 恐惧症 / 躁狂症 / 精神固化 / SAN 上限）
 *
 * 用法：npx tsx tools/check-sanity.mjs
 */
import { sanCheck, psychoanalysisTherapy } from '../packages/shared/src/coc-checks.ts';
import { capSanMax, sanMaxOf } from '../packages/shared/src/sheet.ts';
import { getRulePack } from '../packages/shared/src/rulepacks.ts';
import { COC_MADNESS } from '../packages/shared/src/coc-data.ts';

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

const pack = getRulePack('coc7');

/** 按队列返回检定结果；队列空了就按目标值成功 */
function scriptedRoller(queue = []) {
  let i = 0;
  return (skill, target, difficulty = 'regular') => {
    const item = queue[i++] ?? { roll: 99, success: false };
    return {
      skill,
      target,
      difficulty,
      bonus: 0,
      candidates: [item.roll],
      roll: item.roll,
      outcome: item.outcome ?? (item.success ? 'regular' : 'fail'),
      success: item.success,
      label: item.success ? '常规成功' : '失败',
      detail: `掷出 ${item.roll}，目标 ${target}`,
    };
  };
}

function seq(values, fallback = 0.5) {
  let i = 0;
  return () => values[i++] ?? fallback;
}

function sheetOf(san, mythos = 0, extraSkills = []) {
  return {
    attributes: { STR: 60, CON: 55, SIZ: 65, DEX: 70, APP: 55, INT: 60, POW: 55, EDU: 70, LUCK: 50 },
    skills: [{ name: '克苏鲁神话', value: mythos }, ...extraSkills],
    hp: 12, hpMax: 12, mp: 11, mpMax: 11, san, sanMax: 99,
    conditions: [], items: [],
  };
}

/* ------------------------------------------------------------------ */
console.log('\n[1] 不定性疯狂（一天累计 ≥ 当前 SAN 的 1/5）');
/* ------------------------------------------------------------------ */
const day0 = { todayLoss: 0, dayKey: 0, bouts: [], phobias: [], manias: [] };
const r12 = sanCheck(sheetOf(60), { failLoss: '12' }, pack, seq([]), scriptedRoller(), {
  sanity: day0,
  dayKey: 0,
});
ok('SAN 60 日损 12 → 触发', r12.indefiniteInsane === true, String(r12.todayLoss));
ok('触发时有总结症状', !!r12.summaryBout, r12.summaryBout);

const r11 = sanCheck(sheetOf(60), { failLoss: '11' }, pack, seq([]), scriptedRoller(), {
  sanity: day0,
  dayKey: 0,
});
ok('SAN 60 日损 11 → 不触发', r11.indefiniteInsane === false, String(r11.todayLoss));

// 分两次累计：7 + 5 = 12
const after7 = sanCheck(sheetOf(60), { failLoss: '7' }, pack, seq([]), scriptedRoller(), {
  sanity: day0,
  dayKey: 0,
});
const after12 = sanCheck(sheetOf(after7.sanAfter), { failLoss: '5' }, pack, seq([]), scriptedRoller(), {
  sanity: after7.sanity,
  dayKey: 0,
});
ok('同一天 7 + 5 = 12 → 第二次触发', after12.indefiniteInsane === true, `todayLoss=${after12.todayLoss}`);

const nextDay = sanCheck(sheetOf(48), { failLoss: '5' }, pack, seq([]), scriptedRoller(), {
  sanity: after12.sanity,
  dayKey: 1,
});
ok('跨天后 todayLoss 归零重算', nextDay.todayLoss === 5 && nextDay.indefiniteInsane === false, String(nextDay.todayLoss));
ok('不定性疯狂状态会保留（未治疗）', nextDay.sanity.indefinite === true);

/* ------------------------------------------------------------------ */
console.log('\n[2] 精神固化（SAN < 神话时损失减半）');
/* ------------------------------------------------------------------ */
const armorSheet = sheetOf(30, 50);
const armored = sanCheck(armorSheet, { failLoss: '10' }, pack, seq([]), scriptedRoller(), { dayKey: 0 });
ok('SAN 30 < 神话 50：10 点损失减半为 5', armored.loss === 5, String(armored.loss));
ok('mythosArmor 标记为 true', armored.mythosArmor === true);
const noArmor = sanCheck(sheetOf(60, 50), { failLoss: '10' }, pack, seq([]), scriptedRoller(), { dayKey: 0 });
ok('SAN 60 > 神话 50：不减半', noArmor.loss === 10 && noArmor.mythosArmor === false);

/* ------------------------------------------------------------------ */
console.log('\n[3] SAN 上限 = 99 − 神话');
/* ------------------------------------------------------------------ */
ok('神话 5 → 上限 94', sanMaxOf(sheetOf(99, 5)) === 94);
const capped = capSanMax(sheetOf(99, 5));
ok('capSanMax 把 SAN 压到 94', capped.sanMax === 94 && capped.san === 94);
const capped2 = capSanMax({ ...sheetOf(90, 0), sanMax: 94 });
ok('神话 0 时上限回到 99', capped2.sanMax === 99);
ok('神话 5 时 sanCheck 返回 sanMax 94', sanCheck(sheetOf(99, 5), { failLoss: '1' }, pack, seq([]), scriptedRoller(), { dayKey: 0 }).sanMax === 94);

/* ------------------------------------------------------------------ */
console.log('\n[4] 临时疯狂与恐惧症 / 躁狂症');
/* ------------------------------------------------------------------ */
// INT 检定成功 → 发作；rng 0.85 → 第 9 条（恐惧）
const fear = sanCheck(sheetOf(60), { failLoss: '5' }, pack, seq([0.85, 0.5]), scriptedRoller([{ roll: 99, success: false }, { roll: 1, success: true }]));
ok('单次损失 5 触发临时疯狂', fear.temporaryInsane === true);
ok('发作来自疯狂表（恐惧）', !!fear.bout && fear.bout.includes('恐惧'), fear.bout?.slice(0, 20));
ok('恐惧症结构化写入 sanity.phobias', fear.sanity.phobias.length === 1 && fear.phobia === fear.sanity.phobias[0]);
ok('恐惧症来自 100 条恐惧表', COC_MADNESS.phobias.includes(fear.phobia));

// rng 0.95 → 第 10 条（躁狂）
const mania = sanCheck(sheetOf(60), { failLoss: '5' }, pack, seq([0.95, 0.5]), scriptedRoller([{ roll: 99, success: false }, { roll: 1, success: true }]));
ok('躁狂发作写入 sanity.manias', mania.sanity.manias.length === 1 && mania.mania === mania.sanity.manias[0]);
ok('躁狂症来自 100 条狂躁表', COC_MADNESS.manias.includes(mania.mania));

/* ------------------------------------------------------------------ */
console.log('\n[5] 永久疯狂与精神分析治疗');
/* ------------------------------------------------------------------ */
const dead = sanCheck(sheetOf(3), { failLoss: '5' }, pack, seq([]), scriptedRoller());
ok('SAN 归零 → 永久疯狂', dead.permanentInsane === true && dead.sanAfter === 0);

const sanityState = { todayLoss: 20, dayKey: 2, indefinite: true, bouts: ['失忆'], phobias: ['恐高'], manias: [] };
const therapy = psychoanalysisTherapy({
  sanity: sanityState,
  sheet: sheetOf(40, 0, [{ name: '精神分析', value: 60 }]),
  rng: seq([0.1, 0.5]),
  rollSkill: scriptedRoller([{ roll: 1, success: true }]),
  institution: true,
});
ok('收容治疗成功回复 3 点 SAN', therapy.success && therapy.sanGain === 3, therapy.detail);
ok('意志检定成功 → 脱离不定性疯狂', therapy.recovered === true && therapy.sanity.indefinite === undefined);
ok('治疗不清空恐惧症记录', therapy.sanity.phobias[0] === '恐高');
const failed = psychoanalysisTherapy({
  sanity: sanityState,
  sheet: sheetOf(40),
  rng: seq([0.99]),
  rollSkill: scriptedRoller(),
});
ok('治疗失败不回复、不脱离', !failed.success && failed.sanGain === 0 && failed.sanity.indefinite === true);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
