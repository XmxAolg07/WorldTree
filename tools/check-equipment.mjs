/**
 * 任务 9：装备与资产
 *
 * 用法：npx tsx tools/check-equipment.mjs
 *
 * 覆盖：武器/护甲/载具静态表、故障卡壳、护甲减伤、贯穿、信用评级→资产。
 */
import {
  armorValue,
  creditToAssets,
  evalAssetAmount,
  findArmor,
  findWeapon,
  weaponProfile,
} from '../packages/shared/src/coc-derived.ts';
import { COC_ARMOR, COC_VEHICLES, COC_WEAPONS } from '../packages/shared/src/coc-data.ts';
import { maxDamageOf, resolveAttack } from '../packages/shared/src/coc-checks.ts';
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

function seq(values, fallback = 0.5) {
  let i = 0;
  return () => values[i++] ?? fallback;
}

function scripted(outcomeFor) {
  return (skill, target, difficulty = 'regular') => {
    const success = outcomeFor(skill);
    const roll = success === 'critical' ? 1 : success ? Math.floor(target / 2) : 99;
    const outcome = success === 'critical' ? 'critical' : success ? 'regular' : 'fail';
    return {
      skill,
      target,
      difficulty,
      bonus: 0,
      candidates: [roll],
      roll,
      outcome,
      success: outcome !== 'fail',
      label: success === 'critical' ? '大成功' : success ? '常规成功' : '失败',
      detail: `掷出 ${roll}，目标 ${target}`,
    };
  };
}

/* ------------------------------------------------------------------ */
console.log('\n[1] 静态表');
/* ------------------------------------------------------------------ */
ok('武器表 > 100 条', COC_WEAPONS.length > 100, String(COC_WEAPONS.length));
ok('护甲表 > 50 条', COC_ARMOR.length > 50, String(COC_ARMOR.length));
ok('载具表 > 50 条', COC_VEHICLES.length > 50, String(COC_VEHICLES.length));

const garand = weaponProfile('加兰德M1、M2步枪');
ok('步枪伤害 2D6+4', garand?.damage === '2D6+4', garand?.damage);
ok('步枪故障 100', garand?.malfunction === 100, String(garand?.malfunction));
ok('步枪贯穿', garand?.impale === true);

const springfield = findWeapon('.58 (14.7mm)1855 年式春田步枪');
ok('春田步枪故障 95', springfield?.malfunction === '95', springfield?.malfunction);
ok('按简称也能查到（春田）', !!findWeapon('春田步枪'));
ok('护甲值：厚重皮夹克 = 1', armorValue('厚重皮夹克') === 1, String(armorValue('厚重皮夹克')));
ok('按名字查护甲', !!findArmor('厚重皮夹克'));

/* ------------------------------------------------------------------ */
console.log('\n[2] 故障卡壳（掷 96 ≥ 95）');
/* ------------------------------------------------------------------ */
const oldRevolver = { name: '老左轮', damage: '1D10', skill: '手枪', malfunction: 95, impale: false };
const jammed = resolveAttack({
  weapon: oldRevolver,
  attacker: { name: 'A', skillValue: 70, db: '0' },
  defender: { name: 'B', skill: '闪避', skillValue: 40, hp: 10, hpMax: 10 },
  rng: seq([0.96]),
  rollSkill: (skill, target, difficulty) => ({
    skill, target, difficulty, bonus: 0, candidates: [6], roll: 6,
    outcome: 'regular', success: true, label: '常规成功', detail: '',
  }),
});
ok('掷 96 → 卡壳', jammed.jammed === true);
ok('卡壳不命中、不造成伤害', !jammed.hit && jammed.damage === 0);

const goodGun = { name: '可靠步枪', damage: '1D10', skill: '步枪', malfunction: 100 };
const fine = resolveAttack({
  weapon: goodGun,
  attacker: { name: 'A', skillValue: 70, db: '0' },
  defender: { name: 'B', skill: '闪避', skillValue: 40, hp: 10, hpMax: 10 },
  rng: seq([0.05, 0.05, 0.9, 0.9, 0.7]),
  rollSkill: (skill) => ({
    skill, target: 70, difficulty: 'regular', bonus: 0, candidates: [6], roll: 6,
    outcome: skill === '闪避' ? 'fail' : 'regular', success: skill !== '闪避',
    label: skill === '闪避' ? '失败' : '常规成功', detail: '',
  }),
});
ok('故障 100 不卡壳', !fine.jammed && fine.hit);

/* ------------------------------------------------------------------ */
console.log('\n[3] 护甲减伤 / 贯穿');
/* ------------------------------------------------------------------ */
const hitResult = resolveAttack({
  weapon: { name: '刀', damage: '1D10', skill: '格斗' },
  attacker: { name: 'A', skillValue: 60, db: '0' },
  defender: { name: 'B', skill: '闪避', skillValue: 30, hp: 10, hpMax: 10, armor: 5 },
  rng: seq([0.7]),
  rollSkill: (skill) => ({
    skill, target: 60, difficulty: 'regular', bonus: 0, candidates: [6], roll: 6,
    outcome: skill === '闪避' ? 'fail' : 'regular', success: skill !== '闪避',
    label: '常规成功', detail: '',
  }),
});
ok('伤害 8 − 护甲 5 = 3', hitResult.damage === 3, String(hitResult.damage));
ok('记录护甲吸收 5', hitResult.armorAbsorbed === 5);

const heavy = resolveAttack({
  weapon: { name: '小刀', damage: '1D4', skill: '格斗' },
  attacker: { name: 'A', skillValue: 60, db: '0' },
  defender: { name: 'B', skill: '闪避', skillValue: 30, hp: 10, hpMax: 10, armor: 20 },
  rng: seq([0.05, 0.05, 0.9, 0.9, 0.0]),
  rollSkill: (skill) => ({
    skill, target: 60, difficulty: 'regular', bonus: 0, candidates: [6], roll: 6,
    outcome: skill === '闪避' ? 'fail' : 'regular', success: skill !== '闪避',
    label: '常规成功', detail: '',
  }),
});
ok('护甲超过伤害时不为负', heavy.damage === 0 && heavy.armorAbsorbed === 1, String(heavy.damage));

ok('maxDamageOf(1d8+2) = 10', maxDamageOf('1d8+2') === 10);
ok('maxDamageOf(2d6) = 12', maxDamageOf('2d6') === 12);

const impale = resolveAttack({
  weapon: { name: '长矛', damage: '1D6', skill: '格斗', impale: true },
  attacker: { name: 'A', skillValue: 60, db: '0' },
  defender: { name: 'B', skill: '闪避', skillValue: 30, hp: 20, hpMax: 20 },
  rng: seq([0.5]),
  rollSkill: scripted((skill) => (skill === '格斗' ? 'critical' : false)),
});
ok('贯穿：最大 6 + 追加 1D6', impale.impaled === true && impale.damage === 6 + 4, String(impale.damage));

/* ------------------------------------------------------------------ */
console.log('\n[4] 信用评级 → 资产');
/* ------------------------------------------------------------------ */
ok('CR×2 解析', evalAssetAmount('CR × 2', 30) === 60);
ok('5万 解析', evalAssetAmount('5万', 0) === 50000);
ok('没有 → 0', evalAssetAmount('没有', 99) === 0);

const assets = creditToAssets(30, '1920s');
ok('信用 30 → 标准', assets?.level === '标准', assets?.level);
ok('现金 = CR×2 = 60', assets?.cash === 60, String(assets?.cash));
ok('其他资产 = CR×50 = 1500', assets?.otherAssets === 1500, String(assets?.otherAssets));
ok('消费水平 = 10', assets?.spending === 10, String(assets?.spending));

const rich = creditToAssets(99, '1920s');
ok('信用 99 → 富豪', rich?.level === '富豪', rich?.level);

/* ------------------------------------------------------------------ */
console.log('\n[5] 百科抽样 10 条与静态表一致');
/* ------------------------------------------------------------------ */
const samples = COC_WEAPONS.slice(0, 10);
let same = 0;
for (const w of samples) {
  const prof = weaponProfile(w.name);
  if (prof && prof.damage === w.damage && prof.skill === (w.skill || '格斗')) same++;
}
ok('抽样 10 条一致', same === 10, `${same}/10`);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
