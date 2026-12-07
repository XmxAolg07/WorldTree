/**
 * 任务 10：对抗与追逐
 *
 * 用法：npx tsx tools/check-opposed.mjs
 *
 * 覆盖：剧本 DSL 的 {opposed=潜行:侦查}、序列化往返、对抗胜负与平手规则。
 */
import { compileScript, serializeScript } from '../packages/shared/src/script-dsl.ts';
import { opposedCheck } from '../packages/shared/src/coc-checks.ts';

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

/* ------------------------------------------------------------------ */
console.log('\n[1] 剧本 DSL');
/* ------------------------------------------------------------------ */
const md = `---
title: 对抗测试
rulePack: coc7
---

# 走廊 {id=hall}

你在走廊尽头听见脚步声。

- [潜行过去] -> 门厅 {opposed=潜行:侦查}
- [直接走过去] -> 门厅
`;
const compiled = compileScript(md);
const node = compiled.script.nodes[0];
const choice = node?.choices?.find((c) => c.text === '潜行过去');
ok('编译成功', !!node, compiled.warnings.join('；'));
ok('解析出 opposed', choice?.opposed?.actor === '潜行' && choice?.opposed?.target === '侦查', JSON.stringify(choice?.opposed));
ok('普通选项不受影响', !node?.choices?.find((c) => c.text === '直接走过去')?.opposed);

const back = serializeScript(compiled.script);
ok('序列化包含 opposed', back.includes('opposed=潜行:侦查'), back.split('\n').find((l) => l.includes('opposed')));
const recompiled = compileScript(back);
const again = recompiled.script.nodes[0]?.choices?.find((c) => c.text === '潜行过去');
ok('往返后 opposed 仍在', again?.opposed?.actor === '潜行' && again?.opposed?.target === '侦查');

/* ------------------------------------------------------------------ */
console.log('\n[2] 对抗检定');
/* ------------------------------------------------------------------ */
function roller(queue) {
  let i = 0;
  return (skill, target, difficulty = 'regular') => {
    const it = queue[i++] ?? { outcome: 'fail', success: false, roll: 99 };
    return {
      skill,
      target,
      difficulty,
      bonus: 0,
      candidates: [it.roll ?? 99],
      roll: it.roll ?? 99,
      outcome: it.outcome,
      success: it.success,
      label: it.label ?? (it.success ? '成功' : '失败'),
      detail: `掷出 ${it.roll}`,
    };
  };
}

const actorWin = opposedCheck(
  { actor: { name: '你', skill: '潜行', target: 60 }, target: { name: '守卫', skill: '侦查', target: 50 } },
  roller([
    { outcome: 'regular', success: true, roll: 40 },
    { outcome: 'fail', success: false, roll: 80 },
  ]),
);
ok('成功等级高者胜（actor）', actorWin.winner === 'actor', actorWin.detail);
ok('返回两张检定卡', !!actorWin.actorCheck && !!actorWin.targetCheck);

const targetWin = opposedCheck(
  { actor: { name: '你', skill: '潜行', target: 60 }, target: { name: '守卫', skill: '侦查', target: 50 } },
  roller([
    { outcome: 'fail', success: false, roll: 80 },
    { outcome: 'regular', success: true, roll: 40 },
  ]),
);
ok('对手成功等级更高则对手胜', targetWin.winner === 'target');

const sameRankSkill = opposedCheck(
  { actor: { name: '你', skill: '潜行', target: 60 }, target: { name: '守卫', skill: '侦查', target: 75 } },
  roller([
    { outcome: 'regular', success: true, roll: 40 },
    { outcome: 'regular', success: true, roll: 30 },
  ]),
);
ok('同等级平手 → 技能值高者胜（target 75 > 60）', sameRankSkill.winner === 'target', sameRankSkill.detail);

const tie = opposedCheck(
  { actor: { name: '你', skill: '潜行', target: 60 }, target: { name: '守卫', skill: '侦查', target: 60 } },
  roller([
    { outcome: 'regular', success: true, roll: 40 },
    { outcome: 'regular', success: true, roll: 30 },
  ]),
);
ok('同等级同技能 → 平手', tie.winner === 'tie', tie.detail);

const bothFail = opposedCheck(
  { actor: { name: '你', skill: '潜行', target: 60 }, target: { name: '守卫', skill: '侦查', target: 50 } },
  roller([
    { outcome: 'fail', success: false, roll: 80 },
    { outcome: 'fail', success: false, roll: 90 },
  ]),
);
ok('双方都失败也是平手', bothFail.winner === 'tie');

/* ------------------------------------------------------------------ */
console.log('\n[3] 战斗回归');
/* ------------------------------------------------------------------ */
import { resolveAttack } from '../packages/shared/src/coc-checks.ts';
const fight = resolveAttack({
  weapon: { name: '拳头', damage: '1d3', skill: '格斗', usesDb: true },
  attacker: { name: 'A', skillValue: 50, db: '0' },
  defender: { name: 'B', skill: '闪避', skillValue: 40, hp: 10, hpMax: 10 },
  rng: () => 0.5,
  rollSkill: (skill, target, difficulty) => ({
    skill, target, difficulty, bonus: 0, candidates: [20], roll: 20,
    outcome: skill === '格斗' ? 'regular' : 'fail',
    success: skill === '格斗',
    label: skill === '格斗' ? '常规成功' : '失败',
    detail: '',
  }),
});
ok('战斗仍走攻击/闪避两张检定', !!fight.attack && !!fight.defense);
ok('命中并结算伤害', fight.hit && fight.damage > 0, String(fight.damage));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
