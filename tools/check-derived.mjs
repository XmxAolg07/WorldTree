/**
 * 任务 7：派生值（年龄补正 / DB·Build / MOV）单测
 *
 * 用法：npx tsx tools/check-derived.mjs
 *
 * 全部纯逻辑，不连服务；固定属性、不依赖 rng 的地方不掷骰。
 */
import {
  AGE_ADJUSTMENTS,
  applyAgeToAttributes,
  applyAgeToSheet,
  buildOf,
  damageBonusExpr,
  damageBonusOf,
  moveRate,
  ageAdjustments,
} from '../packages/shared/src/coc-derived.ts';
import { COC_SHEET_SCHEMA, computeDerived, createSheetFromSchema } from '../packages/shared/src/sheet.ts';
import { damageBonus } from '../packages/shared/src/coc-checks.ts';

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
console.log('\n[1] 年龄补正表');
/* ------------------------------------------------------------------ */
ok('30 岁不补正', ageAdjustments(30).attrDelta === 0 && ageAdjustments(30).eduDelta === 0);
ok('39 岁仍不补正', ageAdjustments(39).movePenalty === 0);
ok('40 岁进入 −5/+5 档', ageAdjustments(40).attrDelta === -5 && ageAdjustments(40).eduDelta === 5);
ok('49 / 50 分界', ageAdjustments(49).attrDelta === -5 && ageAdjustments(50).attrDelta === -10);
ok('85 岁 −25/+25、MOV −5', ageAdjustments(85).attrDelta === -25 && ageAdjustments(85).eduDelta === 25 && ageAdjustments(85).movePenalty === 5);
ok('年龄非法按 0 处理不抛错', ageAdjustments(Number.NaN).attrDelta === 0);
ok('表按年龄升序且首档从 0 开始', AGE_ADJUSTMENTS[0].from === 0 && AGE_ADJUSTMENTS.every((b, i, a) => i === 0 || b.from > a[i - 1].from));

const base = { STR: 50, CON: 50, SIZ: 50, DEX: 50, APP: 50, INT: 50, POW: 50, EDU: 50, LUCK: 50 };
const at45 = applyAgeToAttributes(base, 45);
ok(
  '45 岁：STR/CON/DEX/APP −5，EDU +5',
  at45.STR === 45 && at45.CON === 45 && at45.DEX === 45 && at45.APP === 45 && at45.EDU === 55,
);
ok('45 岁：INT/SIZ/POW/LUCK 不变', at45.INT === 50 && at45.SIZ === 50 && at45.POW === 50 && at45.LUCK === 50);
ok('不修改入参（纯函数）', base.STR === 50 && base.EDU === 50);

const low = applyAgeToAttributes({ ...base, STR: 2 }, 80);
ok('属性 clamp 到 1..99', low.STR === 1);
const high = applyAgeToAttributes({ ...base, EDU: 98 }, 80);
ok('EDU 超过 99 时 clamp 到 99', high.EDU === 99);

const sheet30 = { attributes: { ...base }, skills: [], hp: 10, hpMax: 10, mp: 10, mpMax: 10, san: 50, sanMax: 50, conditions: [], items: [] };
const sheet45 = applyAgeToSheet(sheet30, 45);
ok('applyAgeToSheet 记下 age', sheet45.age === 45);
ok('applyAgeToSheet 应用补正', sheet45.attributes.STR === 45);
const again = applyAgeToSheet(sheet45, 45);
ok('同年龄重复调用不叠加', again === sheet45 || again.attributes.STR === 45);
const sheet55 = applyAgeToSheet(sheet45, 55);
ok('45 → 55：先撤销 45 再套 55（−10 而非 −15）', sheet55.attributes.STR === 40, `STR=${sheet55.attributes.STR}`);
ok('45 → 55：EDU 是 +10（不是 +15）', sheet55.attributes.EDU === 60, `EDU=${sheet55.attributes.EDU}`);

/* ------------------------------------------------------------------ */
console.log('\n[2] 伤害加值 / Build 表（全边界）');
/* ------------------------------------------------------------------ */
const cases = [
  [64, '-2', -2],
  [65, '-1', -1],
  [84, '-1', -1],
  [85, '0', 0],
  [124, '0', 0],
  [125, '1d4', 1],
  [164, '1d4', 1],
  [165, '1d6', 2],
  [204, '1d6', 2],
  [205, '2d6', 3],
  [284, '2d6', 3],
  [285, '3d6', 4],
  [364, '3d6', 4],
  [365, '4d6', 5],
  [444, '4d6', 5],
  [445, '5d6', 6],
];
for (const [total, expr, build] of cases) {
  // 把 total 拆成 STR + SIZ，覆盖「两边都算」的情况
  const str = Math.floor(total / 2);
  const siz = total - str;
  const r = damageBonusOf(str, siz);
  ok(`STR+SIZ=${total} → ${expr} / Build ${build}`, r.damage === expr && r.build === build, `实际 ${r.damage}/${r.build}`);
}
const huge = damageBonusOf(500, 500);
ok('1000 点外推为 11d6 / Build 11', huge.damage === '11d6' && huge.build === 11, `${huge.damage}/${huge.build}`);
ok('旧 damageBonus() 兼容且 >204 不再停在 2d6', damageBonus(150, 100) === '2d6' && damageBonus(150, 150) === '3d6');
ok('buildOf 与 damageBonusOf 一致', buildOf(100, 100) === damageBonusOf(100, 100).build);
ok('负数/非法输入不抛错', damageBonusOf(-10, Number.NaN).total === 0);
ok('damageBonusExpr(-2 档)', damageBonusExpr(30, 30) === '-2');

/* ------------------------------------------------------------------ */
console.log('\n[3] MOV');
/* ------------------------------------------------------------------ */
ok('DEX < SIZ → 7', moveRate(50, 70) === 7, `${moveRate(50, 70)}`);
ok('DEX = SIZ → 8', moveRate(60, 60) === 8, `${moveRate(60, 60)}`);
ok('DEX > SIZ → 9', moveRate(80, 50) === 9, `${moveRate(80, 50)}`);
ok('45 岁 −1', moveRate(80, 50, { age: 45 }) === 8);
ok('85 岁 −5', moveRate(80, 50, { age: 85 }) === 4);
ok('护甲再减', moveRate(80, 50, { age: 45, armorPenalty: 2 }) === 6);
ok('最低不为负', moveRate(10, 90, { age: 90, armorPenalty: 10 }) === 0);

/* ------------------------------------------------------------------ */
console.log('\n[4] 建卡时应用 + schema 派生项');
/* ------------------------------------------------------------------ */
let seed = 0;
const makeFixedRng = () => {
  seed = 0;
  return () => {
    // 固定序列，保证可复现且两次生成完全相同
    seed = (seed + 1) % 7;
    return seed / 7;
  };
};
const plain = createSheetFromSchema(COC_SHEET_SCHEMA, { seedRng: makeFixedRng(), rulePackId: 'coc7' });
const aged = createSheetFromSchema(COC_SHEET_SCHEMA, { seedRng: makeFixedRng(), rulePackId: 'coc7', age: 45 });
ok('不传 age 时没有 age 字段', plain.age === undefined);
ok('传 age 时记录年龄', aged.age === 45);
ok(
  '年龄补正在算 HP 上限之前生效（CON 掉了 HP 也掉）',
  aged.attributes.CON === Math.max(1, plain.attributes.CON - 5),
);
ok('EDU 年龄补正生效', aged.attributes.EDU === Math.min(99, plain.attributes.EDU + 5));
ok('HP 上限按补正后的 CON 计算', aged.hpMax === Math.floor((aged.attributes.CON + aged.attributes.SIZ) / 10));

const derived = computeDerived(aged, COC_SHEET_SCHEMA.derived);
const byKey = Object.fromEntries(derived.map((d) => [d.key, d]));
ok('派生项包含 MOV / DB / Build', !!byKey.MOV && !!byKey.DB && !!byKey.BUILD);
ok(
  'MOV 派生值与 moveRate 一致',
  byKey.MOV.value === moveRate(aged.attributes.DEX, aged.attributes.SIZ, { age: 45 }),
);
ok('DB 派生值是查表表达式', byKey.DB.text === damageBonusOf(aged.attributes.STR, aged.attributes.SIZ).damage);
ok('Build 派生值与 buildOf 一致', byKey.BUILD.value === buildOf(aged.attributes.STR, aged.attributes.SIZ));
ok('旧存档没有 age 也能算派生', computeDerived({ ...plain }, COC_SHEET_SCHEMA.derived).length === 3);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
