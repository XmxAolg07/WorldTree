/**
 * 任务 2：失败暂停 / 孤注一掷 / 幸运改判（纯逻辑部分）
 *
 * 用法：npx tsx tools/check-checkprompt.mjs
 *
 * 说明：两阶段续跑的端到端流程由 tools/smoke 或手工验收覆盖；
 * 这里测的是能脱离服务验证的规则语义。
 */
import { runCheck } from '../apps/server/src/engine/resolver.ts';
import { spendLuckToSucceed } from '../packages/shared/src/dice.ts';
import { makeRng } from '../packages/shared/src/protocol.ts';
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

const coc7 = getRulePack('coc7');

/* ------------------------------------------------------------------ */
console.log('\n[1] 规则包开关');
/* ------------------------------------------------------------------ */
ok('coc7 默认失败暂停', coc7.checkPrompt?.onFail === 'pause');
ok('coc7 开启推骰与幸运', coc7.checkPrompt?.push === true && coc7.checkPrompt?.luck === true);
ok('战斗默认不能推骰', coc7.checkPrompt?.allowPushCombat !== true);
ok('理智默认不能推骰', coc7.checkPrompt?.allowPushSanity !== true);
ok('narrative 保持自动（旧行为）', getRulePack('narrative').checkPrompt === undefined);

/* ------------------------------------------------------------------ */
console.log('\n[2] 幸运改判');
/* ------------------------------------------------------------------ */
const base = {
  skill: '侦查',
  target: 70,
  difficulty: 'hard',
  bonus: 0,
  candidates: [85],
  roll: 85,
  outcome: 'fail',
  success: false,
  label: '失败',
  detail: '掷出 85，目标 70',
};
const luck = spendLuckToSucceed(base, 20);
ok('差额按难度阈值算（困难 70/2=35 → 需 50 点）', luck === null, '85−35=50 > 20');

const easyTarget = { ...base, difficulty: 'regular', roll: 60, target: 60 };
const luck2 = spendLuckToSucceed(easyTarget, 10);
ok('常规难度：60−60=0 不需要幸运', luck2 === null);

const failedNear = { ...base, difficulty: 'regular', target: 70, roll: 75 };
const luck3 = spendLuckToSucceed(failedNear, 10);
ok('常规难度差额 = 75−70 = 5', luck3?.spent === 5, String(luck3?.spent));
ok('改判后成功', luck3?.check.success === true);

const fumble = { ...base, difficulty: 'regular', target: 30, roll: 100, outcome: 'fumble' };
ok('大失败不能改判', spendLuckToSucceed(fumble, 999) === null);

const pushed = { ...base, difficulty: 'regular', target: 70, roll: 75, pushed: true };
ok('推骰后不能改判', spendLuckToSucceed(pushed, 999) === null);

const poor = spendLuckToSucceed({ ...base, difficulty: 'regular', target: 70, roll: 95 }, 10);
ok('幸运不足返回 null（前端置灰）', poor === null);

/* ------------------------------------------------------------------ */
console.log('\n[3] 孤注一掷：二次失败 = 大失败');
/* ------------------------------------------------------------------ */
const state = {
  vars: {}, flags: [], scene: '', events: { fired: [], cooldowns: {}, counters: {}, turns: 0 },
  rulePackId: 'coc7', seed: 1,
  sheet: {
    attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, APP: 50, INT: 50, POW: 50, EDU: 50, LUCK: 50 },
    skills: [{ name: '侦查', value: 70 }],
    hp: 10, hpMax: 10, mp: 10, mpMax: 10, san: 50, sanMax: 50,
    conditions: [], items: [],
  },
};

// 两次都失败：目标 70，掷 91 / 81
let calls = 0;
const seq = [0.9, 0.9, 0.8, 0.8];
const rng = () => seq[calls++] ?? 0.5;
const pushResult = runCheck(state, { skill: '侦查' }, coc7, rng, { push: true });
ok('推骰二次失败 → outcome=fumble', pushResult.check?.outcome === 'fumble', pushResult.check?.outcome);
ok('推骰二次失败 → success=false', pushResult.check?.success === false);
ok('结果标记为 pushed', pushResult.check?.pushed === true);

// 先失败再成功
calls = 0;
const seq2 = [0.9, 0.9, 0.15, 0.15];
const rng2 = () => seq2[calls++] ?? 0.5;
const pushWin = runCheck(state, { skill: '侦查' }, coc7, rng2, { push: true });
ok('推骰成功则正常成功', pushWin.check?.success === true && pushWin.check?.pushed === true);

/* ------------------------------------------------------------------ */
console.log('\n[4] 可复现');
/* ------------------------------------------------------------------ */
const r1 = runCheck(state, { skill: '侦查' }, coc7, makeRng(12345), { push: true });
const r2 = runCheck(state, { skill: '侦查' }, coc7, makeRng(12345), { push: true });
ok('同 seed 重演一致', JSON.stringify(r1.check) === JSON.stringify(r2.check));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
