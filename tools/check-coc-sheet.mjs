/**
 * 任务 1：COC 车卡数据接入单测
 *
 * 用法：npx tsx tools/check-coc-sheet.mjs
 *
 * 覆盖：66 项技能与基础值 / 职业数据（含「或」二选一与任选项）/
 * 武器·防具·载具·疯狂表条数 / 随机卡基础值 / 老存档兼容。
 */
import { COC_SHEET_SCHEMA, computeSkillBase, createSheetFromSchema, normalizeSheet, interestPoints, occupationPoints, skillSpendSummary } from '../packages/shared/src/sheet.ts';
import { COC_DATA, COC_SKILLS, COC_WEAPONS, COC_ARMOR, COC_VEHICLES, COC_MADNESS } from '../packages/shared/src/coc-data.ts';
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

/* ------------------------------------------------------------------ */
console.log('\n[1] 66 项技能与基础值');
/* ------------------------------------------------------------------ */
const pack = getRulePack('coc7');
const skills = pack.sheetSchema.skills;
ok('coc7 技能数 ≥ 60', skills.length >= 60, `${skills.length} 项`);
ok('技能数与生成数据一致', skills.length === COC_SKILLS.length);
ok('技能 key 不含 ①②③ 占位符', skills.every((s) => !/[①②③④⑤]/.test(s.key)), '按「技艺:表演」形式展开');
ok('技能 baseFormula 都是合法公式', skills.every((s) => typeof s.baseFormula === 'string' && s.baseFormula.length > 0));

const byKey = Object.fromEntries(skills.map((s) => [s.key, s]));
const staticCases = [
  ['会计', 5], ['人类学', 1], ['估价', 5], ['考古学', 1], ['技艺:表演', 5], ['取悦', 15],
  ['攀爬', 20], ['计算机使用', 5], ['信用评级', 0], ['克苏鲁神话', 0], ['格斗:斗殴', 25],
  ['射击:手枪', 20], ['图书馆使用', 20], ['聆听', 20], ['医学', 1], ['妙手', 10], ['侦查', 25],
];
for (const [key, want] of staticCases) {
  ok(`技能「${key}」基础值 = ${want}`, byKey[key] && Number(byKey[key].baseFormula) === want,
    byKey[key] ? `实际 ${byKey[key].baseFormula}` : '缺少该技能');
}
ok('闪避基础值是 DEX/2', byKey['闪避']?.baseFormula === 'DEX/2');
ok('母语基础值是 EDU', byKey['母语']?.baseFormula === 'EDU');
ok('技能带六类分组', skills.every((s) => ['调查', '交涉', '战斗', '特技', '支援', '学问'].includes(s.group ?? '')));

/* ------------------------------------------------------------------ */
console.log('\n[2] 职业数据');
/* ------------------------------------------------------------------ */
ok('职业数量 > 200', COC_DATA.occupations.length > 200, `${COC_DATA.occupations.length} 个（原表实际行数）`);
const student = COC_DATA.occupations.find((o) => o.name.includes('学生'));
ok('存在学生职业', !!student);
ok('学生序号 106', student?.index === 106, `index=${student?.index}`);
ok('学生信用 5-10', student?.creditMin === 5 && student?.creditMax === 10);
ok('学生职业属性 EDU*4', student?.attrFormula === 'EDU*4');
ok('学生本职技能含图书馆使用/聆听', student?.skills.includes('图书馆使用') && student?.skills.includes('聆听'));
ok(
  '学生有「语言（母语或外语）」任选',
  student?.skillChoices.some((c) => Array.isArray(c.from) && c.from.includes('母语')),
);
ok(
  '学生有「三个学习的专业」「任意两项特长」',
  student?.skillChoices.some((c) => c.from === 'academic') && student?.skillChoices.some((c) => c.from === 'any'),
);

const detective = COC_DATA.occupations.find((o) => o.name === '私家侦探');
ok('含「或」的职业不自动取 max（attrFormula 为 null）', detective?.attrFormula === null);
ok(
  '「教育×2＋力量或敏捷×2」解析成两组候选',
  !!detective &&
    detective.attrChoices.length === 2 &&
    detective.attrChoices[0].join() === 'EDU*2' &&
    detective.attrChoices[1].join() === 'STR*2,DEX*2',
  JSON.stringify(detective?.attrChoices),
);

const actor = COC_DATA.occupations.find((o) => o.name === '演员-戏剧演员');
ok(
  '「两项社交技能（取悦…）」解析成具体四项',
  !!actor &&
    actor.skillChoices.some(
      (c) => c.count === 2 && Array.isArray(c.from) && c.from.join() === '取悦,话术,恐吓,说服',
    ),
);

/* ------------------------------------------------------------------ */
console.log('\n[3] 装备与规则资料条数');
/* ------------------------------------------------------------------ */
ok('武器表 > 100 条', COC_WEAPONS.length > 100, `${COC_WEAPONS.length} 条`);
ok('防具表 > 50 条', COC_ARMOR.length > 50, `${COC_ARMOR.length} 条`);
ok('载具表 > 50 条', COC_VEHICLES.length > 50, `${COC_VEHICLES.length} 条`);
ok('疯狂即时症状 10 条', COC_MADNESS.immediate.length === 10);
ok('疯狂总结症状 10 条', COC_MADNESS.summary.length === 10);
ok('恐惧症 100 条', COC_MADNESS.phobias.length === 100);
ok('狂躁症 100 条', COC_MADNESS.manias.length === 100);
ok('资产表含 1920s 美国', COC_DATA.assets.some((a) => a.title.includes('1920')));
ok('资产表有 6 档生活水平', COC_DATA.assets[0]?.tiers.length === 6);
ok('属性注释 8 项', COC_DATA.attributeNotes.length === 8);
ok('快速参考非空', COC_DATA.quickReference.length > 200);
ok('可选规则块 ≥ 3', COC_DATA.optionalRules.length >= 3);

/* ------------------------------------------------------------------ */
console.log('\n[4] 随机卡基础值（固定 rng）+ 老存档兼容');
/* ------------------------------------------------------------------ */
let seed = 0;
const rng = () => {
  seed = (seed + 1) % 11;
  return seed / 11;
};
const sheet = createSheetFromSchema(COC_SHEET_SCHEMA, { seedRng: rng, rulePackId: 'coc7' });
const sheetSkills = Object.fromEntries(sheet.skills.map((s) => [s.name, s.value]));
ok('随机卡技能条数 = schema 条数', sheet.skills.length === skills.length);
const randomCases = ['会计', '人类学', '估价', '技艺:表演', '取悦', '攀爬', '计算机使用', '法律', '历史', '急救'];
let randomOk = 0;
for (const key of randomCases) {
  const def = byKey[key];
  const expected = computeSkillBase(sheet, def);
  if (sheetSkills[key] === expected) randomOk++;
  else console.log(`    ! ${key}: ${sheetSkills[key]} ≠ ${expected}`);
}
ok('随机卡抽样 10 项基础值正确', randomOk === 10, `${randomOk}/10`);
ok('闪避 = floor(DEX/2)', sheetSkills['闪避'] === Math.floor(sheet.attributes.DEX / 2));
ok('母语 = EDU', sheetSkills['母语'] === sheet.attributes.EDU);

const legacy = normalizeSheet({
  attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, APP: 50, INT: 50, POW: 50, EDU: 50, LUCK: 50 },
  skills: [{ name: '会计', value: 40 }],
  hp: 10, hpMax: 10, mp: 10, mpMax: 10, san: 50, sanMax: 50,
  conditions: [], items: [],
});
ok('老存档 normalize 不丢技能', legacy.skills[0].value === 40);
ok('老存档补齐 resources/conditions', !!legacy.resources && Array.isArray(legacy.conditions));

/* ------------------------------------------------------------------ */
console.log('\n[5] 点数制车卡（职业点 / 兴趣点 / 超支 / 软上限）');
/* ------------------------------------------------------------------ */
const pointSheet = {
  attributes: { STR: 60, CON: 55, SIZ: 65, DEX: 70, APP: 55, INT: 60, POW: 55, EDU: 70, LUCK: 50 },
  skills: [],
  hp: 12, hpMax: 12, mp: 11, mpMax: 11, san: 55, sanMax: 55,
  conditions: [], items: [],
};
const studentOcc = COC_DATA.occupations.find((o) => o.index === 106);
ok('学生职业点 = EDU×4 = 280', occupationPoints(studentOcc, pointSheet) === 280,
  String(occupationPoints(studentOcc, pointSheet)));
ok('兴趣点 = INT×2 = 120', interestPoints(60) === 120);
ok('没有职业时职业点为 null', occupationPoints(null, pointSheet) === null);

pointSheet.skills = [
  { name: '会计', value: 85, occupation: true, paidWith: 'occupation' },
  { name: '侦查', value: 40, paidWith: 'interest' },
  { name: '克苏鲁神话', value: 30, occupation: true, paidWith: 'occupation' },
];
const spend1 = skillSpendSummary(pointSheet, { skills }, studentOcc);
ok('职业点已用 = 80 + 30 = 110', spend1.occupationSpent === 110, String(spend1.occupationSpent));
ok('兴趣点已用 = 40 - 25 = 15', spend1.interestSpent === 15, String(spend1.interestSpent));
ok('剩余点数正确', spend1.occupationRemaining === 170 && spend1.interestRemaining === 105);
ok('技能 85 超过本职软上限 80 只提示', spend1.warnings.some((w) => w.includes('会计') && w.includes('80')));
ok('克苏鲁神话允许点、不提示上限', !spend1.warnings.some((w) => w.includes('克苏鲁神话')));

pointSheet.skills.push(
  { name: '历史', value: 60, paidWith: 'interest' },
  { name: '法律', value: 60, paidWith: 'interest' },
  { name: '医学', value: 60, paidWith: 'interest' },
);
const spend2 = skillSpendSummary(pointSheet, { skills }, studentOcc);
ok('兴趣点超支时 remaining 为负（不抛错）', spend2.interestRemaining < 0, String(spend2.interestRemaining));
ok('超支有明确 warning', spend2.warnings.some((w) => w.includes('兴趣点超支')));

const occ2 = COC_DATA.occupations.find((o) => o.index === 2); // 会计师 EDU*4
pointSheet.occupationId = occ2.index;
const spend3 = skillSpendSummary(pointSheet, { skills }, occ2);
ok('换职业后点数按新公式重算', spend3.occupationBudget === 280);
ok('换职业不丢已加的点', pointSheet.skills.find((s) => s.name === '会计').value === 85);

// 信用评级 = 技能「信用评级」，一起消耗职业点
pointSheet.skills.push({ name: '信用评级', value: 30, occupation: true, paidWith: 'occupation' });
const spendCredit = skillSpendSummary(pointSheet, { skills }, occ2);
ok(
  '信用评级计入职业点消耗',
  spendCredit.occupationSpent === spend1.occupationSpent + 30,
  `${spendCredit.occupationSpent}`,
);
const synced = normalizeSheet({ ...pointSheet, creditRating: 30 });
ok('normalize 后信用评级与技能同步', synced.creditRating === 30 && synced.skills.find((s) => s.name === '信用评级')?.value === 30);
const synced2 = normalizeSheet({ ...pointSheet, skills: pointSheet.skills.filter((s) => s.name !== '信用评级'), creditRating: 12 });
ok('老卡只有 creditRating 时自动补技能', synced2.skills.find((s) => s.name === '信用评级')?.value === 12);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
