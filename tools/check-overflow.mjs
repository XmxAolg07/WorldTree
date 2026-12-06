/**
 * 任务 4：属性触顶（90 追加 1d10 / 封顶 99 / 溢出给其它属性）
 *
 * 用法：npx tsx tools/check-overflow.mjs
 */
import { applyAttributeOverflow, rollAttributes } from '../packages/shared/src/sheet.ts';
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

/** 依次返回给定值的 rng */
function seq(values) {
  let i = 0;
  return () => values[i++] ?? 0;
}

const config = { trigger: 90, die: 10, cap: 99, spillToOthers: true };

/* ------------------------------------------------------------------ */
console.log('\n[1] 90 + 1d10');
/* ------------------------------------------------------------------ */
const plus9 = applyAttributeOverflow({ STR: 90, CON: 40, SIZ: 50 }, seq([0.8]), config);
ok('90 + 9 → 99（封顶）', plus9.STR === 99, String(plus9.STR));
ok('未溢出时不改其它属性', plus9.CON === 40 && plus9.SIZ === 50);

const plus10 = applyAttributeOverflow({ STR: 90, CON: 40, SIZ: 50 }, seq([0.95, 0]), config);
ok('90 + 10 → 99，多出的 1 点给其它属性', plus10.STR === 99 && plus10.CON === 41, JSON.stringify(plus10));

const plus5 = applyAttributeOverflow({ STR: 90, CON: 40 }, seq([0.45]), config);
ok('90 + 5 → 95', plus5.STR === 95, String(plus5.STR));

const notTrigger = applyAttributeOverflow({ STR: 85, CON: 40 }, seq([0.95, 0]), config);
ok('没掷到 90 不追加', notTrigger.STR === 85 && notTrigger.CON === 40);

/* ------------------------------------------------------------------ */
console.log('\n[2] 边界');
/* ------------------------------------------------------------------ */
const allFull = applyAttributeOverflow({ STR: 99, CON: 99 }, seq([0.95, 0]), config);
ok('全满时溢出丢弃、不报错', allFull.STR === 99 && allFull.CON === 99);

const noSpill = applyAttributeOverflow({ STR: 90, CON: 40 }, seq([0.95]), {
  ...config,
  spillToOthers: false,
});
ok('spillToOthers=false 时不外溢', noSpill.STR === 99 && noSpill.CON === 40);

const multi = applyAttributeOverflow({ STR: 90, CON: 90, SIZ: 40 }, seq([0.95, 0.95, 0, 0]), config);
ok(
  '两项都 90：各自追加，溢出点分给未满项',
  multi.STR === 99 && multi.CON === 99 && multi.SIZ === 42,
  JSON.stringify(multi),
);

ok('不修改入参', JSON.stringify({ STR: 90, CON: 40 }) === JSON.stringify({ STR: 90, CON: 40 }) && (() => {
  const input = { STR: 90, CON: 40 };
  applyAttributeOverflow(input, seq([0.95, 0]), config);
  return input.STR === 90 && input.CON === 40;
})());

/* ------------------------------------------------------------------ */
console.log('\n[3] 整卡随机：同 seed 可复现');
/* ------------------------------------------------------------------ */
const schema = {
  attributes: [
    { key: 'A', label: 'A', roll: '3d6*5', min: 1, max: 99 },
    { key: 'B', label: 'B', roll: '3d6*5', min: 1, max: 99 },
  ],
  resources: [],
  skills: [],
};
const values = [0.99, 0.99, 0.99, 0, 0, 0, 0.99, 0];
const roll1 = rollAttributes(schema, seq(values), config);
ok('A 掷出 90 → 追加 10 → 99，B 得到溢出 1 点', roll1.A === 99 && roll1.B === 16, JSON.stringify(roll1));
const roll2 = rollAttributes(schema, seq(values), config);
ok('同 seed 重演一致', JSON.stringify(roll1) === JSON.stringify(roll2));

const pack = getRulePack('coc7');
ok('coc7 规则包启用了 attributeOverflow', pack.attributeOverflow?.trigger === 90 && pack.attributeOverflow?.die === 10);
ok('其它规则包默认关闭', !getRulePack('narrative').attributeOverflow);

const plain = rollAttributes(schema, seq(values));
ok('不传配置时保持旧行为（不追加）', plain.A === 90 && plain.B === 15, JSON.stringify(plain));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
