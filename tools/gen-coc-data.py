#!/usr/bin/env python
"""从 doc/COC7空白卡CY22.3.xlsx 生成 packages/shared/src/coc-data.ts。

设计原则（与 AGENT-TASK.md 一致）：
- 一次性生成静态 TS，运行时不解析 xlsx、不新增依赖。
- 只读源文件，不改参考卡。
- 归一化失败时保留原文，并记 null / warnings，绝不抛错导致生成中断。

用法：
    python tools/gen-coc-data.py
    python tools/gen-coc-data.py --check   # 只打印统计与未识别项，不写文件

输出：packages/shared/src/coc-data.ts
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

try:
    import openpyxl
except ImportError:  # pragma: no cover
    print('需要 openpyxl：python -m pip install openpyxl', file=sys.stderr)
    sys.exit(1)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'doc', 'COC7空白卡CY22.3.xlsx')
OUT = os.path.join(ROOT, 'packages', 'shared', 'src', 'coc-data.ts')

# ---------------------------------------------------------------------------
# 文本工具
# ---------------------------------------------------------------------------

def cell(ws, row: int, col: int):
    v = ws.cell(row, col).value
    if v is None:
        return ''
    if isinstance(v, (int, float)):
        return str(v)
    return str(v).strip()


def clean(v: str) -> str:
    """压掉多余空白，保留换行。"""
    s = v.replace('\r\n', '\n').replace('\r', '\n')
    s = re.sub(r'[ \t\u3000]+', ' ', s)
    s = re.sub(r'\n{3,}', '\n\n', s)
    return s.strip()


def one_line(v: str) -> str:
    return re.sub(r'\s+', ' ', clean(v)).strip()


SEP_RE = re.compile(r'^[—\-_=]{3,}$')


# ---------------------------------------------------------------------------
# 技能：66 项（人物卡技能表）+ 附表注释
# ---------------------------------------------------------------------------

CARD_LEFT_ROWS = range(16, 50)   # F=技能名, J=基础值
CARD_RIGHT_ROWS = range(16, 49)  # AB=技能名, AF=基础值

# 人物卡用 ①②③ 表示「自选子技能」。按任务书要求展开成 `技艺:表演` 这类键，
# 而不是把 ①②③ 写进数据。这里挑每个专业化组里最常用的三项，
# 其余靠 sheetSchema.freeSkills 让玩家自行添加。
SPECIALTY_SLOTS = {
    '技艺①': ('技艺:表演', 5),
    '技艺②': ('技艺:美术', 5),
    '技艺③': ('技艺:摄影', 5),
    '格斗①': ('格斗:斧', 15),
    '格斗②': ('格斗:剑', 20),
    '格斗③': ('格斗:矛', 20),
    '射击①': ('射击:步枪/霰弹枪', 25),
    '射击②': ('射击:冲锋枪', 15),
    '射击③': ('射击:弓术', 15),
    '外语①': ('外语:拉丁文', 1),
    '外语②': ('外语:英语', 1),
    '外语③': ('外语:法语', 1),
    '科学①': ('科学:生物学', 1),
    '科学②': ('科学:化学', 1),
    '科学③': ('科学:数学', 10),
    '驾驶：': ('驾驶:通用', 1),
    '生存：': ('生存:通用', 10),
    '学识：': ('学识:自定义', 1),
}

# 官方六类（附表 G4:L4 的技能雷达分类）
SKILL_GROUP = {
    '会计': '学问', '人类学': '学问', '估价': '学问', '考古学': '学问',
    '取悦': '交涉', '攀爬': '特技', '计算机使用': '学问', '信用评级': '交涉',
    '克苏鲁神话': '学问', '乔装': '特技', '闪避': '战斗', '汽车驾驶': '特技',
    '电气维修': '特技', '电子学': '特技', '话术': '交涉', '急救': '支援',
    '历史': '学问', '恐吓': '交涉', '跳跃': '特技', '母语': '学问',
    '法律': '学问', '图书馆使用': '学问', '聆听': '调查', '锁匠': '特技',
    '机械维修': '特技', '医学': '支援', '博物学': '学问', '导航': '调查',
    '神秘学': '学问', '操作重型机械': '特技', '说服': '交涉', '精神分析': '支援',
    '心理学': '调查', '骑术': '特技', '妙手': '特技', '侦查': '调查',
    '潜行': '特技', '游泳': '特技', '投掷': '特技', '追踪': '调查',
    '驯兽': '支援', '潜水': '特技', '爆破': '特技', '读唇': '调查',
    '催眠': '支援', '炮术': '战斗',
    '技艺:表演': '特技', '技艺:美术': '特技', '技艺:摄影': '特技',
    '格斗:斗殴': '战斗', '格斗:斧': '战斗', '格斗:剑': '战斗', '格斗:矛': '战斗',
    '射击:手枪': '战斗', '射击:步枪/霰弹枪': '战斗', '射击:冲锋枪': '战斗', '射击:弓术': '战斗',
    '外语:拉丁文': '学问', '外语:英语': '学问', '外语:法语': '学问',
    '科学:生物学': '学问', '科学:化学': '学问', '科学:数学': '学问',
    '驾驶:通用': '特技', '生存:通用': '特技', '学识:自定义': '学问',
}

# 基础值补充：人物卡里是公式的槽位，按官方规则写死公式文本
BASE_OVERRIDE = {
    '闪避': 'DEX/2',
    '母语': 'EDU',
    '信用评级': '0',
    '克苏鲁神话': '0',
}


def parse_base(raw: str, name: str) -> str:
    if name in BASE_OVERRIDE:
        return BASE_OVERRIDE[name]
    s = raw.strip()
    if not s:
        return '0'
    if s.startswith('='):
        up = s.upper()
        if 'INT(DEX/2)' in up:
            return 'DEX/2'
        if 'AG5' in up:  # 母语 = EDU 单元格
            return 'EDU'
        return '0'
    m = re.match(r'^(\d+(?:\.\d+)?)%?$', s)
    if m:
        return m.group(1)
    return '0'


def read_card_skills(wb) -> list[dict]:
    ws = wb['人物卡']
    out: list[dict] = []
    for r in CARD_LEFT_ROWS:
        name = one_line(cell(ws, r, 6))
        name = re.sub(r'\s*Ω$', '', name).strip()
        if not name:
            continue
        # 「格斗：」「射击：」的子类型写在右边一列（斗殴 / 手枪）
        sub = one_line(cell(ws, r, 8))
        if name.endswith('：') and sub:
            name = f'{name[:-1]}:{sub}'
        out.append({'rawName': name, 'base': parse_base(cell(ws, r, 10), name)})
    for r in CARD_RIGHT_ROWS:
        name = one_line(cell(ws, r, 28))  # AB
        name = re.sub(r'\s*Ω$', '', name).strip()
        if not name:
            continue
        out.append({'rawName': name, 'base': parse_base(cell(ws, r, 32), name)})  # AF
    # 自定义技能不是固定技能，不占 66 项
    out = [s for s in out if s['rawName'] not in ('自定义技能',)]
    return out


def read_skill_notes(wb) -> dict:
    """附表 B95:K212：技能名 -> 注释/特殊/难度/孤注一掷。"""
    ws = wb['附表']
    notes: dict[str, dict] = {}
    group = None
    for r in range(95, 213):
        name = one_line(cell(ws, r, 2))
        if not name:
            continue
        if SEP_RE.match(name):
            group = None
            continue
        base = cell(ws, r, 3)
        special = one_line(cell(ws, r, 4))
        if base in ('——', '') and not special:
            # 组头，如「艺术与手艺」「格斗」「射击」「科学」
            if name:
                group = name
            continue
        if base == '——' and special:
            group = name
            continue
        record = {
            'base': base,
            'special': special,
            'difficulty': one_line(cell(ws, r, 5)),
            'note': clean(cell(ws, r, 6)),
            'pushHint': clean(cell(ws, r, 9)),
            'pushFail': clean(cell(ws, r, 10)),
            'pushMadness': clean(cell(ws, r, 11)),
            'group': group,
        }
        if '的子项' in special and group:
            record['parent'] = group
        notes.setdefault(name, record)
    return notes


def read_skill_meta(wb) -> list[dict]:
    """66 项技能 + 注释合并。"""
    raw = read_card_skills(wb)
    notes = read_skill_notes(wb)

    # 叶子名 -> 注释（附表里的专业化名）
    leaf_lookup: dict[str, dict] = {}
    for name, rec in notes.items():
        parent = rec.get('parent')
        leaf_lookup[name] = rec
        if parent:
            leaf_lookup.setdefault(name, rec)

    skills = []
    for s in raw:
        raw_name = s['rawName']
        if raw_name in SPECIALTY_SLOTS:
            key, base = SPECIALTY_SLOTS[raw_name]
        elif raw_name.endswith('：'):
            key = raw_name[:-1]
            base = s['base']
        else:
            key = raw_name
            base = s['base']

        leaf = key.split(':')[-1]
        note = {}
        if leaf in notes:
            note = notes[leaf]
        elif key in notes:
            note = notes[key]
        elif key.startswith('外语'):
            note = notes.get('外语', {})
        elif key.startswith('驾驶'):
            note = notes.get('驾驶', {})
        elif key.startswith('生存'):
            note = notes.get('生存：', notes.get('生存', {}))
        elif key.startswith('学识'):
            note = notes.get('学识：', notes.get('学识', {}))
        elif key.startswith('技艺'):
            note = notes.get('艺术与手艺', {})

        skills.append({
            'key': key,
            'name': key,
            'base': str(base),
            'group': SKILL_GROUP.get(key, '调查'),
            'note': note.get('note', ''),
            'special': note.get('special', ''),
            'difficulty': note.get('difficulty', ''),
            'pushHint': note.get('pushHint', ''),
            'pushFail': note.get('pushFail', ''),
            'pushMadness': note.get('pushMadness', ''),
        })
    return skills


# ---------------------------------------------------------------------------
# 职业：职业列表
# ---------------------------------------------------------------------------

SOCIAL = ['取悦', '话术', '恐吓', '说服']

SKILL_ALIAS = {
    '图书馆': '图书馆使用',
    '考古': '考古学',
    '自然': '博物学',
    '骑乘': '骑术',
    '计算机': '计算机使用',
    '动物驯养': '驯兽',
    '母语或外语': '母语',
    '语言学': '母语',
    '侦察': '侦查',
    '艺术': '技艺:表演',
    '艺术/工艺': '技艺:表演',
    '工艺': '技艺:表演',
    '驾驶': '驾驶:通用',
    '生存': '生存:通用',
    '学识': '学识:自定义',
    '技艺': '技艺:表演',
    '手艺': '技艺:表演',
    '艺术及手艺': '技艺:表演',
    '艺术与手艺': '技艺:表演',
    '其他语言': '外语:拉丁文',
    '拉丁语': '外语:拉丁文',
    '自行车驾驶': '驾驶:通用',
    '马车驾驶': '驾驶:通用',
    '重型机械操作': '操作重型机械',
    '心理学。': '心理学',
    '从对方的服饰判定其地位和收入等': '估价',
    '斗殴': '格斗:斗殴',
    '钳工': '技艺:表演',
    '驾驶：船': '驾驶:通用',
    '驾驶:船': '驾驶:通用',
    '驾驶：飞行器': '驾驶:通用',
    '驾驶:飞行器': '驾驶:通用',
}

# 只写组名时：展开为该组全部子技能，由玩家选一个
GROUP_MEMBERS = {
    '技艺': ['技艺:表演', '技艺:美术', '技艺:摄影'],
    '格斗': ['格斗:斗殴', '格斗:斧', '格斗:剑', '格斗:矛'],
    '射击': ['射击:手枪', '射击:步枪/霰弹枪', '射击:冲锋枪', '射击:弓术'],
    '科学': ['科学:生物学', '科学:化学', '科学:数学'],
    '外语': ['外语:拉丁文', '外语:英语', '外语:法语'],
    '语言': ['母语', '外语:拉丁文', '外语:英语', '外语:法语'],
    '驾驶': ['驾驶:通用'],
    '生存': ['生存:通用'],
    '学识': ['学识:自定义'],
}

ATTR_KEYS = {
    '力量': 'STR', '体质': 'CON', '体型': 'SIZ', '敏捷': 'DEX',
    '外貌': 'APP', '智力': 'INT', '意志': 'POW', '教育': 'EDU', '幸运': 'LUCK',
}

CN_NUM = {
    '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5,
    '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '几': 1,
}
NUM_ALT = '一|两|二|三|四|五|六|七|八|九|十|几|\\d+'


def num_of(token: str) -> int:
    token = token.strip()
    if token in CN_NUM:
        return CN_NUM[token]
    m = re.search(r'\d+', token)
    return int(m.group()) if m else 1


def parse_credit(text: str):
    t = one_line(text)
    m = re.search(r'(\d+)\s*[-~－—～]\s*(\d+)', t)
    if m:
        return int(m.group(1)), int(m.group(2))
    m = re.search(r'^(\d+)$', t)
    if m:
        return int(m.group(1)), int(m.group(1))
    return None, None


def split_outer(text: str) -> list[str]:
    """按中文逗号/顿号切分，但括号内的分隔符不切。"""
    out, buf, depth = [], '', 0
    for ch in text:
        if ch in '（(':
            depth += 1
        elif ch in '）)':
            depth = max(0, depth - 1)
        if ch in '，,、；;' and depth == 0:
            if buf.strip():
                out.append(buf.strip())
            buf = ''
        else:
            buf += ch
    if buf.strip():
        out.append(buf.strip())
    return out


TRAILING = re.compile(r'[。．.｡]+$')
GEN_ANY_WORDS = ('特长', '技能', '学术', '专业', '领域', '相关')


def normalize_skill_token(token: str) -> dict | None:
    """把单个技能片段归一化为 {skills:[...]} / {choice:{...}} / None。"""
    # 源表里常带批注：「潜行。※经KP允许 可用催眠替换其中一项」
    t = token.split('※')[0]
    t = one_line(t)
    t = re.sub(r'^以及', '', t).strip()
    t = TRAILING.sub('', t).strip()
    if not t:
        return None

    # 「（乔装、钳工）中的一种」
    m = re.match(r'^[（(]([^）)]+)[）)](?:中|里)?(?:的)?(?:一|两|二|三|任选[一二三\d]+)(?:种|项)?$', t)
    if m:
        picks = [p.strip() for p in split_outer(m.group(1)) if p.strip()]
        keys: list[str] = []
        for p in picks:
            keys.extend(pick_keys(p))
        return {'choice': {'count': 1, 'from': list(dict.fromkeys(keys)), 'label': t}}

    # 「从以下任选两种：（……）」/「从以下中最多选取三个：（……）」
    m = re.search(r'(?:从以下|以下)(?:中)?(?:任选|最多选取|选取|选择)(%s)(?:种|项|个)?[：:](.+)' % NUM_ALT, t)
    if m:
        picks = [p.strip() for p in split_outer(m.group(2).strip('（）()')) if p.strip()]
        keys = []
        for p in picks:
            keys.extend(pick_keys(p))
        return {'choice': {'count': num_of(m.group(1)), 'from': list(dict.fromkeys(keys)), 'label': t}}

    # 「至多六种额外的学识技巧作为个人专长」→ 任意六项
    m = re.search(r'至多(%s)(?:种|项)' % NUM_ALT, t)
    if m:
        return {'choice': {'count': num_of(m.group(1)), 'from': 'any', 'label': t}}

    # 「下面任选两项：急救、医学、……」
    m = re.search(r'下面任选(%s)项[：:](.+)' % NUM_ALT, t)
    if m:
        picks = [p.strip() for p in split_outer(m.group(2))]
        keys = [SKILL_ALIAS.get(p, p) for p in picks if p]
        return {'choice': {'count': num_of(m.group(1)), 'from': keys, 'label': t}}

    # N 项社交技能（取悦、话术、恐吓、说服）—— 必须排在「任意 N 项」之前，
    # 否则「两项社交技能（…）」会被当成「任意两项」。
    m = re.search(r'(%s)项社交技能[（(]([^）)]*)[）)]' % NUM_ALT, t)
    if m:
        picks = [x.strip() for x in re.split(r'[、,，/]', m.group(2)) if x.strip()]
        picks = [p for p in picks if p in SOCIAL] or SOCIAL
        return {'choice': {'count': num_of(m.group(1)), 'from': picks, 'label': t}}

    # 「下面任选两项：急救、医学、……」
    m = re.search(r'下面任选(%s)项[：:](.+)' % NUM_ALT, t)
    if m:
        picks = [p.strip() for p in split_outer(m.group(2))]
        keys = []
        for p in picks:
            keys.extend(pick_keys(p))
        return {'choice': {'count': num_of(m.group(1)), 'from': list(dict.fromkeys(keys)), 'label': t}}

    # 任意 N 项（个人或时代）特长 / 其他技能 / 学术领域
    m = re.search(r'(?:任意|下面)?(%s)项(?:其他)?' % NUM_ALT, t)
    if m and any(w in t for w in GEN_ANY_WORDS):
        return {'choice': {'count': num_of(m.group(1)), 'from': 'any', 'label': t}}

    # 一项/两项/三个学习的专业
    m = re.search(r'(一|两|二|三|\d+)(?:个|项)?学习的专业', t)
    if m:
        return {'choice': {'count': num_of(m.group(1)), 'from': 'academic', 'label': t}}

    # 括号里带「任一 / 任二 / 任选N」
    m = re.match(r'^([^（(]+)[（(](任一|任二|任三|任选[一二三四1-9]|任意)[）)]$', t)
    if m:
        base = m.group(1).strip()
        key = SKILL_ALIAS.get(base, base)
        return {'choice': {'count': 1, 'from': [key], 'label': t}}

    # 「导航或科学（……）」：先剥括号，再按「或」拆
    m = re.match(r'^([^（(]+)[（(]([^）)]*)[）)]$', t)
    if m:
        base, inner = m.group(1).strip(), m.group(2).strip()
        if '或' in base:
            candidates = [b.strip() for b in base.split('或') if b.strip()]
            keys = []
            for b in candidates:
                k = SKILL_ALIAS.get(b, b)
                if k in ('外语',):
                    keys.extend(['外语:拉丁文', '外语:英语', '外语:法语'])
                elif k == '科学':
                    keys.extend([f'科学:{x.strip()}' for x in re.split(r'[、,，或/]', inner) if x.strip()])
                else:
                    keys.append(k)
            return {'choice': {'count': 1, 'from': list(dict.fromkeys(keys)), 'label': t}}
        if base == '语言':
            return {'choice': {'count': 1, 'from': ['母语', '外语:拉丁文', '外语:英语', '外语:法语'], 'label': t}}
        if base == '技艺':
            if inner in ('任一', '任选'):
                return {'choice': {'count': 1, 'from': ['技艺:表演', '技艺:美术', '技艺:摄影'], 'label': t}}
            return {'skills': [f'技艺:{inner}']}
        if base == '格斗':
            if inner in ('任一', '任选'):
                return {'choice': {'count': 1, 'from': ['格斗:斗殴', '格斗:斧', '格斗:剑', '格斗:矛'], 'label': t}}
            return {'skills': [f'格斗:{inner}']}
        if base == '射击':
            if inner in ('任一', '任选'):
                return {'choice': {'count': 1, 'from': ['射击:手枪', '射击:步枪/霰弹枪', '射击:冲锋枪', '射击:弓术'], 'label': t}}
            return {'skills': [f'射击:{inner}']}
        if base == '科学':
            picks = [x.strip() for x in re.split(r'[、,，或/]', inner) if x.strip()]
            keys = [f'科学:{p}' for p in picks]
            if len(keys) == 1:
                return {'skills': keys}
            return {'choice': {'count': 1, 'from': keys, 'label': t}}
        if base == '外语':
            if inner in ('任一', '任选'):
                return {'choice': {'count': 1, 'from': ['外语:拉丁文', '外语:英语', '外语:法语'], 'label': t}}
            key = f'外语:{inner}'
            if inner == '拉丁文':
                return {'skills': [key]}
            return {'choice': {'count': 1, 'from': ['外语:拉丁文', '外语:英语', '外语:法语'], 'label': t}}
        if base in ('驾驶', '生存'):
            return {'skills': [f'{base}:通用']}
        if base == '语言':
            return {'choice': {'count': 1, 'from': ['母语', '外语:拉丁文', '外语:英语', '外语:法语'], 'label': t}}
        # 其它「X（说明）」：取主技能
        key = SKILL_ALIAS.get(base, base)
        return {'skills': [key]}

    # X 或 Y
    if '或' in t and not t.startswith('任意'):
        parts = [p.strip() for p in t.split('或') if p.strip()]
        keys = []
        for p in parts:
            k = SKILL_ALIAS.get(p, p)
            if k == '外语':
                keys.extend(['外语:拉丁文', '外语:英语', '外语:法语'])
            elif k == '科学':
                keys.append('科学:生物学')
            elif k == '驾驶':
                keys.append('驾驶:通用')
            elif k == '生存':
                keys.append('生存:通用')
            else:
                keys.append(k)
        if keys:
            return {'choice': {'count': 1, 'from': list(dict.fromkeys(keys)), 'label': t}}

    key = SKILL_ALIAS.get(t, t)
    if key in GROUP_MEMBERS:
        return {'choice': {'count': 1, 'from': list(GROUP_MEMBERS[key]), 'label': t}}
    return {'skills': [key]}


def pick_keys(p: str) -> list[str]:
    """把候选技能名转成 key；组名展开成全部子技能，去掉括号里的说明。"""
    p = TRAILING.sub('', one_line(p)).strip()
    if not p:
        return []
    m = re.match(r'^([^（(]+)[（(][^）)]*[）)]$', p)
    base = (m.group(1) if m else p).strip()
    key = SKILL_ALIAS.get(base, base)
    if key in GROUP_MEMBERS:
        return list(GROUP_MEMBERS[key])
    return [key]


def parse_occupation_skills(text: str) -> dict:
    skills: list[str] = []
    choices: list[dict] = []
    unmatched: list[str] = []
    for token in split_outer(TRAILING.sub('', one_line(text))):
        res = normalize_skill_token(token)
        if not res:
            continue
        if 'skills' in res:
            skills.extend(res['skills'])
        elif 'choice' in res:
            choices.append(res['choice'])
    # 去重保序
    skills = list(dict.fromkeys(skills))
    return {'skills': skills, 'skillsText': text, 'skillChoices': choices, 'unmatched': unmatched}


def attr_formula_of(text: str) -> str | None:
    formula = text
    for cn, key in ATTR_KEYS.items():
        formula = formula.replace(cn, key)
    formula = formula.replace('×', '*').replace('＋', '+').replace('　', '')
    formula = re.sub(r'\s+', '', formula)
    if not formula or not re.fullmatch(r'[A-Z0-9+*()/.-]+', formula):
        return None
    return formula


def attr_choices_from_text(text: str) -> tuple[str | None, list[list[str]]]:
    """职业属性：教育×4 / 教育×2＋敏捷×2 / 力量或敏捷×2。

    「或」= 玩家二选一（任务书明确要求不要自动取 max），所以返回候选公式组。
    「力量或敏捷×2」的倍率要分给每个候选，得到 STR*2 / DEX*2 两组。
    """
    t = one_line(text)
    if not t:
        return None, []
    if '或' not in t:
        return attr_formula_of(t), []
    groups: list[list[str]] = []
    for part in re.split(r'[＋+]', t):
        alts = [a.strip() for a in part.split('或') if a.strip()]
        if not alts:
            continue
        last_mult = re.search(r'[×*]\s*(\d+)\s*$', alts[-1])
        if last_mult and len(alts) > 1:
            n = last_mult.group(1)
            alts = [
                a if re.search(r'[×*]\s*\d+\s*$', a) else f'{a}×{n}'
                for a in alts
            ]
        group = [attr_formula_of(a) or a for a in alts]
        groups.append(group)
    return None, groups


def read_occupations(wb) -> list[dict]:
    ws = wb['职业列表']
    out = []
    for r in range(2, ws.max_row + 1):
        idx = cell(ws, r, 1)
        name = one_line(cell(ws, r, 2))
        if not name or not re.fullmatch(r'\d+', idx):
            continue
        index = int(idx)
        if index <= 1:
            continue  # 0=说明行，1=自定义职业
        credit_text = one_line(cell(ws, r, 4))
        cmin, cmax = parse_credit(credit_text)
        attr_text = one_line(cell(ws, r, 5))
        formula, choices = attr_choices_from_text(attr_text)
        points_formula = cell(ws, r, 6)
        if points_formula.startswith('='):
            points_formula = points_formula[1:]
        else:
            points_formula = ''
        parsed = parse_occupation_skills(cell(ws, r, 7))
        out.append({
            'index': index,
            'name': name,
            'creditMin': cmin,
            'creditMax': cmax,
            'creditText': credit_text,
            'attrFormula': formula,
            'attrFormulaText': attr_text,
            'attrChoices': choices,
            'pointsFormula': points_formula,
            'skillsText': cell(ws, r, 7),
            'skills': parsed['skills'],
            'skillChoices': parsed['skillChoices'],
            'relations': clean(cell(ws, r, 11)),
            'description': clean(cell(ws, r, 13)),
        })
    return out


# ---------------------------------------------------------------------------
# 武器 / 防具 / 载具 / 资产 / 疯狂表 / 属性注释
# ---------------------------------------------------------------------------

def read_weapons(wb) -> list[dict]:
    ws = wb['武器列表 战斗']
    out = []
    for r in range(2, ws.max_row + 1):
        name = one_line(cell(ws, r, 2))
        if not name or SEP_RE.match(name) or re.fullmatch(r'\d+(\.\d+)?', name):
            continue
        out.append({
            'name': name,
            'skill': one_line(cell(ws, r, 3)),
            'damage': one_line(cell(ws, r, 4)),
            'range': one_line(cell(ws, r, 5)),
            'impale': one_line(cell(ws, r, 6)),
            'attacksPerRound': one_line(cell(ws, r, 7)),
            'ammo': one_line(cell(ws, r, 8)),
            'malfunction': one_line(cell(ws, r, 9)),
            'eras': one_line(cell(ws, r, 10)),
            'price': one_line(cell(ws, r, 11)),
            'invented': one_line(cell(ws, r, 12)),
            'type': one_line(cell(ws, r, 13)),
            'note': clean(cell(ws, r, 14)),
        })
    return out


def read_armor(wb) -> list[dict]:
    ws = wb['防具表 载具表']
    out = []
    for r in range(2, ws.max_row + 1):
        name = one_line(cell(ws, r, 2))
        if not name or SEP_RE.match(name) or re.fullmatch(r'\d+(\.\d+)?', name):
            continue
        out.append({
            'name': name,
            'protection': one_line(cell(ws, r, 3)),
            'movPenalty': one_line(cell(ws, r, 4)),
            'coverage': one_line(cell(ws, r, 5)),
            'species': one_line(cell(ws, r, 6)),
            'vsPierce': one_line(cell(ws, r, 7)),
            'eras': one_line(cell(ws, r, 8)),
            'price': one_line(cell(ws, r, 9)),
            'type': one_line(cell(ws, r, 10)),
            'note': clean(cell(ws, r, 11)),
        })
    return out


def read_vehicles(wb) -> list[dict]:
    ws = wb['防具表 载具表']
    out = []
    for r in range(2, ws.max_row + 1):
        name = one_line(cell(ws, r, 17))  # Q
        if not name or SEP_RE.match(name):
            continue
        out.append({
            'name': name,
            'skill': one_line(cell(ws, r, 18)),
            'mov': one_line(cell(ws, r, 19)),
            'build': one_line(cell(ws, r, 20)),
            'passengerArmor': one_line(cell(ws, r, 21)),
            'passengers': one_line(cell(ws, r, 22)),
            'driveBuild': one_line(cell(ws, r, 23)),
            'rideBuild': one_line(cell(ws, r, 24)),
            'eras': one_line(cell(ws, r, 25)),
            'type': one_line(cell(ws, r, 26)),
            'note': clean(cell(ws, r, 27)),
        })
    return out


def read_asset_table(ws, header_row: int, label: str) -> dict:
    tiers = []
    # header_row 是币种行，+1 是「生活水平/信用评级/…」表头，数据在 +2 .. +7
    for r in range(header_row + 2, header_row + 8):
        level = one_line(cell(ws, r, 5))
        if not level:
            continue
        credit = one_line(cell(ws, r, 6))
        cmin, cmax = parse_credit(credit)
        tiers.append({
            'level': level,
            'creditMin': cmin,
            'creditMax': cmax,
            'creditText': credit,
            'cash': one_line(cell(ws, r, 7)),
            'otherAssets': one_line(cell(ws, r, 9)),
            'spending': one_line(cell(ws, r, 11)),
        })
    return {'title': label, 'currency': one_line(cell(ws, header_row, 5)) or label, 'tiers': tiers}


def read_assets(wb) -> list[dict]:
    ws = wb['资产及物价参考']
    tables = [
        read_asset_table(ws, 6, '1920s 美国'),
        read_asset_table(ws, 15, '现代 美国'),
    ]
    return [t for t in tables if t['tiers']]


def read_madness(wb) -> dict:
    ws = wb['疯狂表']
    immediate, summary = [], []
    for r in range(4, 14):
        v = clean(cell(ws, r, 4))
        if v:
            immediate.append(v)
    for r in range(4, 14):
        v = clean(cell(ws, r, 7))
        if v:
            summary.append(v)

    ws2 = wb['附表']
    phobias, manias = [], []
    for r in range(114, 214):
        p = clean(cell(ws2, r, 14))  # N
        if p:
            phobias.append(p)
        m = clean(cell(ws2, r, 20))  # T
        if m:
            manias.append(m)
    return {'immediate': immediate, 'summary': summary, 'phobias': phobias, 'manias': manias}


ATTR_NOTE_COLUMNS = [
    ('STR', '力量', 2, 3), ('CON', '体质', 8, 9), ('SIZ', '体型', 14, 15), ('DEX', '敏捷', 20, 21),
    ('APP', '外貌', 26, 27), ('INT', '智力', 32, 33), ('POW', '意志', 38, 39), ('EDU', '教育', 44, 45),
]


def read_attribute_notes(wb) -> list[dict]:
    ws = wb['属性注释']
    out = []
    for key, label, vcol, tcol in ATTR_NOTE_COLUMNS:
        values = []
        seen = set()
        for r in range(9, 26):
            v = one_line(cell(ws, r, vcol))
            t = clean(cell(ws, r, tcol))
            if not t or v in seen:
                continue
            seen.add(v)
            values.append({'value': v or '—', 'text': t})
        desc = clean(cell(ws, 27, tcol))
        high = clean(cell(ws, 32, tcol))
        low = clean(cell(ws, 36, tcol))
        remark = clean(cell(ws, 40, tcol))
        out.append({
            'key': key,
            'label': label,
            'values': values,
            'description': desc,
            'high': high,
            'low': low,
            'remark': remark,
        })
    return out


def read_quick_reference(wb) -> str:
    ws = wb['人物卡']
    lines = ['## 快速参考规则', '']
    for r in range(118, 146):
        row_bits = []
        for c in range(1, 30):
            v = clean(cell(ws, r, c))
            if v:
                row_bits.append(v)
        if not row_bits:
            continue
        line = ' · '.join(row_bits)
        lines.append(f'- {line}')
    return '\n'.join(lines)


def read_optional_rules(wb) -> list[dict]:
    blocks = []

    def collect(sheet: str, start: int, end: int, col: int, title: str) -> None:
        parts = []
        for r in range(start, end + 1):
            v = clean(cell(wb[sheet], r, col))
            if v:
                parts.append(v)
        if parts:
            blocks.append({'title': title, 'body': '\n\n'.join(parts)})

    collect('技能注释', 64, 148, 2, '技能可选规则')
    collect('技能注释', 94, 112, 2, '技能等级保险（可选）')
    collect('疯狂表', 23, 60, 3, '疯狂与理智可选规则')
    collect('疯狂表', 23, 60, 6, '疯狂与理智少见规则')
    return blocks


def read_poisons(wb) -> list[dict]:
    ws = wb['附表']
    out = []
    for r in range(38, 60):
        name = one_line(cell(ws, r, 9))  # I
        if not name or name in ('毒剂名称', '毒剂示例'):
            continue
        out.append({
            'name': name,
            'onset': one_line(cell(ws, r, 10)),
            'symptoms': clean(cell(ws, r, 11)),
            'damage': one_line(cell(ws, r, 12)),
            'note': clean(cell(ws, r, 13)),
        })
    return out


def read_experience_packages(wb) -> list[dict]:
    ws = wb['附表']
    out = []
    for r in range(20, 27):
        name = one_line(cell(ws, r, 2))  # B
        if not name or name in ('名称', '无'):
            continue
        out.append({
            'name': name,
            'sanLoss': one_line(cell(ws, r, 3)),
            'skillValue': one_line(cell(ws, r, 4)),
            'note': clean(cell(ws, r, 5)),
        })
    return out


# ---------------------------------------------------------------------------
# 输出 TS
# ---------------------------------------------------------------------------

def ts_json(value, indent: int = 2) -> str:
    return json.dumps(value, ensure_ascii=False, indent=indent)


TS_HEADER = '''/**
 * COC 7 版静态资料（自动生成，请勿手改）
 *
 * 来源：doc/COC7空白卡CY22.3.xlsx（只读参考卡）
 * 生成：python tools/gen-coc-data.py
 *
 * 为什么生成静态 TS 而不是运行时读 xlsx：
 *  - 不引入 xlsx 运行时依赖（红线：不加运行时依赖）
 *  - 服务端 / 前端共用同一份常量，构建期就能类型检查
 *  - 内容即代码，仓库自带数据，换机器不用带原始表格
 *
 * 归一化失败的字段保留原文（如职业属性里的「或」二选一），
 * 由 UI 提示玩家与 KP 商议，而不是在生成期抛错。
 */

export interface CocSkillData {
  key: string;
  name: string;
  /** 基础值：数字字符串（'5'）或公式（'DEX/2'、'EDU'） */
  base: string;
  /** 六类：调查 / 交涉 / 战斗 / 特技 / 支援 / 学问 */
  group: string;
  note?: string;
  special?: string;
  difficulty?: string;
  pushHint?: string;
  pushFail?: string;
  pushMadness?: string;
}

export interface CocOccupationSkillChoice {
  count: number;
  /** 具体技能列表，或 'any'（任意特长）/ 'academic'（学术专业） */
  from: string[] | 'any' | 'academic';
  label?: string;
}

export interface CocOccupation {
  index: number;
  name: string;
  creditMin: number | null;
  creditMax: number | null;
  creditText: string;
  /** 职业属性公式（已转成 STR/EDU 形式）；含「或」时为 null */
  attrFormula: string | null;
  attrFormulaText: string;
  /** 「力量或敏捷」这类二选一：每组是候选属性名，由玩家选 */
  attrChoices: string[][];
  /** 技能点公式（如 'EDU*4'） */
  pointsFormula: string;
  skillsText: string;
  skills: string[];
  skillChoices: CocOccupationSkillChoice[];
  relations: string;
  description: string;
}

export interface CocWeapon {
  name: string;
  skill: string;
  damage: string;
  range: string;
  impale: string;
  attacksPerRound: string;
  ammo: string;
  malfunction: string;
  eras: string;
  price: string;
  invented: string;
  type: string;
  note: string;
}

export interface CocArmor {
  name: string;
  protection: string;
  movPenalty: string;
  coverage: string;
  species: string;
  vsPierce: string;
  eras: string;
  price: string;
  type: string;
  note: string;
}

export interface CocVehicle {
  name: string;
  skill: string;
  mov: string;
  build: string;
  passengerArmor: string;
  passengers: string;
  driveBuild: string;
  rideBuild: string;
  eras: string;
  type: string;
  note: string;
}

export interface CocAssetTier {
  level: string;
  creditMin: number | null;
  creditMax: number | null;
  creditText: string;
  cash: string;
  otherAssets: string;
  spending: string;
}

export interface CocAssetTable {
  title: string;
  currency: string;
  tiers: CocAssetTier[];
}

export interface CocMadnessData {
  immediate: string[];
  summary: string[];
  phobias: string[];
  manias: string[];
}

export interface CocAttributeNote {
  key: string;
  label: string;
  values: { value: string; text: string }[];
  description: string;
  high: string;
  low: string;
  remark: string;
}

export interface CocRuleBlock {
  title: string;
  body: string;
}

export interface CocPoison {
  name: string;
  onset: string;
  symptoms: string;
  damage: string;
  note: string;
}

export interface CocExperiencePackage {
  name: string;
  sanLoss: string;
  skillValue: string;
  note: string;
}

export interface CocData {
  skills: CocSkillData[];
  occupations: CocOccupation[];
  weapons: CocWeapon[];
  armor: CocArmor[];
  vehicles: CocVehicle[];
  assets: CocAssetTable[];
  madness: CocMadnessData;
  attributeNotes: CocAttributeNote[];
  quickReference: string;
  optionalRules: CocRuleBlock[];
  poisons: CocPoison[];
  experiencePackages: CocExperiencePackage[];
}

'''

TS_FOOTER = '''
/** 技能表（66 项，见 build 脚本的 SPECIALTY_SLOTS 说明） */
export const COC_SKILLS: CocSkillData[] = COC_DATA.skills;
/** 技能表按 key 索引，引擎查注释 / 前端的百科用 */
export const COC_SKILL_BY_KEY: Record<string, CocSkillData> = Object.fromEntries(
  COC_DATA.skills.map((s) => [s.key, s]),
);
export const COC_OCCUPATIONS: CocOccupation[] = COC_DATA.occupations;
export const COC_WEAPONS: CocWeapon[] = COC_DATA.weapons;
export const COC_ARMOR: CocArmor[] = COC_DATA.armor;
export const COC_VEHICLES: CocVehicle[] = COC_DATA.vehicles;
export const COC_MADNESS: CocMadnessData = COC_DATA.madness;
export const COC_ATTRIBUTE_NOTES: CocAttributeNote[] = COC_DATA.attributeNotes;

/** 按名词查技能基础值（'技艺:表演' → 5） */
export function cocSkillBase(key: string): number | null {
  const hit = COC_SKILL_BY_KEY[key];
  if (!hit) return null;
  const n = Number(hit.base);
  return Number.isFinite(n) ? n : null;
}
'''

SKILL_TS = 'export interface CocSkillData'
OCC_TS = 'export interface CocOccupation {'


def build_data() -> tuple[dict, list[str]]:
    wb = openpyxl.load_workbook(SRC, data_only=True)
    warnings: list[str] = []

    skills = read_skill_meta(wb)
    if len(skills) < 60:
        warnings.append(f'技能只有 {len(skills)} 项，少于 60')

    occupations = read_occupations(wb)
    if len(occupations) < 200:
        warnings.append(f'职业只有 {len(occupations)} 条（任务书写的 282 与实际表格不符）')

    known = {s['key'] for s in skills}
    known_leaves = {s['key'].split(':')[0] for s in skills} | known
    unknown: dict[str, list[str]] = {}
    for occ in occupations:
        for key in occ['skills']:
            if key not in known and key.split(':')[0] not in known_leaves:
                unknown.setdefault(key, []).append(occ['name'])
    for key, names in sorted(unknown.items(), key=lambda kv: -len(kv[1])):
        warnings.append(f'未知技能 {key}（{len(names)} 个职业，如「{names[0]}」）')

    data = {
        'skills': skills,
        'occupations': occupations,
        'weapons': read_weapons(wb),
        'armor': read_armor(wb),
        'vehicles': read_vehicles(wb),
        'assets': read_assets(wb),
        'madness': read_madness(wb),
        'attributeNotes': read_attribute_notes(wb),
        'quickReference': read_quick_reference(wb),
        'optionalRules': read_optional_rules(wb),
        'poisons': read_poisons(wb),
        'experiencePackages': read_experience_packages(wb),
    }
    return data, warnings


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true', help='只打印统计，不写文件')
    args = ap.parse_args()

    data, warnings = build_data()
    summary = {
        'skills': len(data['skills']),
        'occupations': len(data['occupations']),
        'weapons': len(data['weapons']),
        'armor': len(data['armor']),
        'vehicles': len(data['vehicles']),
        'assets': sum(len(t['tiers']) for t in data['assets']),
        'immediate': len(data['madness']['immediate']),
        'summary': len(data['madness']['summary']),
        'phobias': len(data['madness']['phobias']),
        'manias': len(data['madness']['manias']),
        'attrNotes': len(data['attributeNotes']),
        'poisons': len(data['poisons']),
        'experience': len(data['experiencePackages']),
    }
    print('统计：', json.dumps(summary, ensure_ascii=False))
    if warnings:
        print(f'警告 {len(warnings)} 条（前 40）：')
        for w in warnings[:40]:
            print('  -', w)
    if args.check:
        return 0

    body = TS_HEADER + 'export const COC_DATA: CocData = ' + ts_json(data) + ';\n' + TS_FOOTER
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(body)
    print('written', OUT, os.path.getsize(OUT), 'bytes')
    return 0


if __name__ == '__main__':
    sys.exit(main())
