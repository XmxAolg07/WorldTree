/**
 * 任务 8：伤害与生死（重伤 / 昏迷 / 濒死 / 急救 / 医学 / 自然恢复 / 环境伤害）
 *
 * 用法：npx tsx tools/check-wounds.mjs
 */
import {
  applyDamage,
  dyingCheck,
  makeCombatant,
  naturalRecovery,
  rollEnvironmentDamage,
  useFirstAid,
  useMedicine,
} from '../packages/shared/src/coc-checks.ts';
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

function roller(success, roll = success ? 1 : 99) {
  return (skill, target, difficulty = 'regular') => ({
    skill,
    target,
    difficulty,
    bonus: 0,
    candidates: [roll],
    roll,
    outcome: success ? 'regular' : 'fail',
    success,
    label: success ? '常规成功' : '失败',
    detail: `掷出 ${roll}，目标 ${target}`,
  });
}

function seq(values, fallback = 0.5) {
  let i = 0;
  return () => values[i++] ?? fallback;
}

/* ------------------------------------------------------------------ */
console.log('\n[1] 伤害顺序');
/* ------------------------------------------------------------------ */
const hp10 = makeCombatant({ id: 'a', name: 'A', dex: 50, hp: 10, hpMax: 10 });
const d5 = applyDamage(hp10, 5, false);
ok('HP10 受 5 → 重伤', d5.combatant.majorWound && d5.combatant.hp === 5, d5.notes.join('，'));
ok('重伤写入状态标签', d5.combatant.conditions.includes('重伤'));
ok('HP>0 时没有濒死/昏迷', !d5.combatant.dying && !d5.combatant.unconscious);

const hp3 = makeCombatant({ id: 'b', name: 'B', dex: 50, hp: 3, hpMax: 3 });
const d4 = applyDamage(hp3, 4, false);
ok('HP3 受 4 → 濒死', d4.combatant.dying && d4.combatant.hp === 0, d4.notes.join('，'));
ok('濒死不标昏迷', !d4.combatant.unconscious);

const light = makeCombatant({ id: 'c', name: 'C', dex: 50, hp: 5, hpMax: 20 });
const d5b = applyDamage(light, 5, false);
ok('HP 归零但未重伤 → 只昏迷（修掉旧 bug）', d5b.combatant.unconscious && !d5b.combatant.dying, d5b.notes.join('，'));
ok('未重伤不写重伤标签', !d5b.combatant.majorWound);

/* ------------------------------------------------------------------ */
console.log('\n[2] 重伤且 HP>0：CON 失败昏迷');
/* ------------------------------------------------------------------ */
const h12 = makeCombatant({ id: 'd', name: 'D', dex: 50, hp: 12, hpMax: 12 });
const ko = applyDamage(h12, 6, false, { con: 50, rollSkill: roller(false) });
ok('CON 失败 → 昏迷', ko.knockedOut && ko.combatant.unconscious, ko.notes.join('，'));
ok('CON 检定结果被返回', ko.conCheck?.success === false);
const stand = applyDamage(h12, 6, false, { con: 50, rollSkill: roller(true) });
ok('CON 成功 → 保持清醒', !stand.combatant.unconscious && stand.combatant.hp === 6);

/* ------------------------------------------------------------------ */
console.log('\n[3] 濒死每轮 CON');
/* ------------------------------------------------------------------ */
const dyingSheet = {
  attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, APP: 50, INT: 50, POW: 50, EDU: 50, LUCK: 50 },
  skills: [], hp: 0, hpMax: 10, mp: 10, mpMax: 10, san: 50, sanMax: 50, conditions: [], items: [],
};
const survive = dyingCheck(dyingSheet, makeRng(1), roller(true));
ok('CON 成功 → 撑住', survive.survived === true);
const perish = dyingCheck(dyingSheet, makeRng(1), roller(false));
ok('CON 失败 → 死亡', perish.survived === false);

/* ------------------------------------------------------------------ */
console.log('\n[4] 急救 / 医学 / 自然恢复');
/* ------------------------------------------------------------------ */
const aid = useFirstAid({ hp: 0, dying: true, target: 60, rollSkill: roller(true) });
ok('急救成功：回复 1 HP 并稳定', aid.success && aid.healed === 1 && aid.stabilized && aid.hpAfter === 1);
const aidFail = useFirstAid({ hp: 0, dying: true, target: 60, rollSkill: roller(false) });
ok('急救失败：不稳定', !aidFail.success && !aidFail.stabilized);

const med = useMedicine({ hp: 2, target: 60, rng: seq([0.9]), rollSkill: roller(true) });
ok('医学成功：+1D3', med.success && med.healed >= 1 && med.healed <= 3, String(med.healed));
const medFail = useMedicine({ hp: 2, target: 60, rng: seq([0.9]), rollSkill: roller(false) });
ok('医学失败：不回复', !medFail.success && medFail.healed === 0);

const daily = naturalRecovery({ hp: 5, hpMax: 10, majorWound: false, rng: seq([]) });
ok('未重伤每天 +1', daily.healed === 1 && daily.hpAfter === 6);
const weeklyFail = naturalRecovery({ hp: 5, hpMax: 10, majorWound: true, con: 50, rng: seq([0.9]), rollSkill: roller(false) });
ok('重伤每周 CON 失败不回复', weeklyFail.healed === 0 && weeklyFail.hpAfter === 5);
const weeklyOk = naturalRecovery({ hp: 5, hpMax: 10, majorWound: true, con: 50, rng: seq([0.9]), rollSkill: roller(true) });
ok('重伤每周 CON 成功 +1D3', weeklyOk.healed >= 1 && weeklyOk.healed <= 3, String(weeklyOk.healed));

/* ------------------------------------------------------------------ */
console.log('\n[5] 环境伤害');
/* ------------------------------------------------------------------ */
const fall = rollEnvironmentDamage('fall-concrete', makeRng(7), 30);
ok('坠落 30 英尺 = 3×1D10', fall.expr === '1d10×3' && fall.damage >= 3 && fall.damage <= 30, `${fall.expr} → ${fall.damage}`);
const fire = rollEnvironmentDamage('fire', makeRng(7));
ok('火焰 1D6', fire.damage >= 1 && fire.damage <= 6);

/* ------------------------------------------------------------------ */
console.log('\n[6] 可复现');
/* ------------------------------------------------------------------ */
const r1 = rollEnvironmentDamage('fall-grass', makeRng(42), 20);
const r2 = rollEnvironmentDamage('fall-grass', makeRng(42), 20);
ok('同 seed 环境伤害一致', r1.damage === r2.damage);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
