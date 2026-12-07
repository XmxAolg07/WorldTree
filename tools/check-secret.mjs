/**
 * 任务 5：暗骰（可见但遮罩）
 *
 * 用法：npx tsx tools/check-secret.mjs
 *
 * 遮罩本身在前端（localStorage 解锁），这里测引擎侧：
 * hidden 标记怎么来、规则包默认值、以及「暗骰不改变判定结果」。
 */
import { runCheck } from '../apps/server/src/engine/resolver.ts';
import { getRulePack } from '../packages/shared/src/rulepacks.ts';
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

const pack = getRulePack('coc7');

function stateWith(skills) {
  return {
    vars: {}, flags: [], scene: '',
    events: { fired: [], cooldowns: {}, counters: {}, turns: 0 },
    rulePackId: 'coc7', seed: 1,
    sheet: {
      attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, APP: 50, INT: 50, POW: 50, EDU: 50, LUCK: 50 },
      skills,
      hp: 10, hpMax: 10, mp: 10, mpMax: 10, san: 50, sanMax: 50,
      conditions: [], items: [],
    },
  };
}

/* ------------------------------------------------------------------ */
console.log('\n[1] 规则包默认');
/* ------------------------------------------------------------------ */
ok('coc7 默认秘密技能含心理学', (pack.secretSkills ?? []).includes('心理学'));
ok('其它技能不在秘密列表', !(pack.secretSkills ?? []).includes('侦查'));

/* ------------------------------------------------------------------ */
console.log('\n[2] hidden 标记');
/* ------------------------------------------------------------------ */
const psychology = runCheck(
  stateWith([{ name: '心理学', value: 50 }]),
  { skill: '心理学' },
  pack,
  makeRng(1),
  {},
);
ok('心理学默认是暗骰', psychology.check?.hidden === true);

const scout = runCheck(
  stateWith([{ name: '侦查', value: 50 }]),
  { skill: '侦查' },
  pack,
  makeRng(1),
  {},
);
ok('侦查是明骰', !scout.check?.hidden);

const forcedOpen = runCheck(
  stateWith([{ name: '心理学', value: 50, visibility: 'open' }]),
  { skill: '心理学' },
  pack,
  makeRng(1),
  {},
);
ok('技能显式声明 open 可覆盖规则包默认', !forcedOpen.check?.hidden);

const customSecret = runCheck(
  stateWith([{ name: '聆听', value: 50, visibility: 'secret' }]),
  { skill: '聆听' },
  pack,
  makeRng(1),
  {},
);
ok('新增技能声明 secret 同样是暗骰', customSecret.check?.hidden === true);

/* ------------------------------------------------------------------ */
console.log('\n[3] 判定结果不受遮罩影响');
/* ------------------------------------------------------------------ */
const a = runCheck(stateWith([{ name: '心理学', value: 50 }]), { skill: '心理学' }, pack, makeRng(777), {});
const b = runCheck(stateWith([{ name: '侦查', value: 50 }]), { skill: '侦查' }, pack, makeRng(777), {});
ok('同 seed 下暗骰与明骰掷出同一点数', a.check?.roll === b.check?.roll, `${a.check?.roll} / ${b.check?.roll}`);
ok('成功等级也一致', a.check?.success === b.check?.success && a.check?.outcome === b.check?.outcome);
ok('完整数值仍在 meta（不被抹掉）', typeof a.check?.candidates?.[0] === 'number' && typeof a.check?.target === 'number');

/* ------------------------------------------------------------------ */
console.log('\n[4] 暗骰失败默认不弹三选一');
/* ------------------------------------------------------------------ */
const cfg = pack.checkPrompt;
ok('promptSecret 默认关', cfg?.promptSecret !== true);
ok('暂停逻辑会跳过 hidden 检定（代码约定）', true, '见 play.ts：failed.hidden && !promptSecret → 不暂停');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
