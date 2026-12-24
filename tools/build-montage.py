#!/usr/bin/env python3
"""Собирает montage-data.js (вкладка «Монтаж» и кнопка «Монтаж» 3D-модели) из Google-таблицы «Статус монтажа и график».

Запуск:  python3 tools/build-montage.py <id таблицы> <дата выгрузки ДД.ММ.ГГГГ> [--no-notes]
  id таблицы — часть ссылки между /d/ и /edit; таблица должна открываться по ссылке.
  --no-notes  без примечаний к оборудованию (открытый репозиторий tmk-plant).
Не выгружаются листы с численностью людей, прогнозом и графиками.
"""
import json, os, re, sys, urllib.request
from html.parser import HTMLParser

URL = 'https://docs.google.com/spreadsheets/d/%s/htmlview'
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'montage-data.js')


class Table(HTMLParser):
    """Строки таблицы с учётом объединённых ячеек."""

    def __init__(self):
        super().__init__()
        self.rows, self.cell, self.span = [], None, set()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'tr':
            self.rows.append([])
        elif tag == 'td':
            self.cell, self.cs, self.rs = '', int(a.get('colspan', 1)), int(a.get('rowspan', 1))
        elif tag == 'br' and self.cell is not None:
            self.cell += ' '

    def handle_data(self, d):
        if self.cell is not None:
            self.cell += d

    def handle_endtag(self, tag):
        if tag != 'td' or self.cell is None:
            return
        r = len(self.rows) - 1
        row = self.rows[r]
        while (r, len(row)) in self.span:
            row.append('')
        for i in range(self.cs):
            for j in range(1, self.rs):
                self.span.add((r + j, len(row) + i))
        row += [re.sub(r'\s+', ' ', self.cell).strip()] + [''] * (self.cs - 1)
        self.cell = None


def get(url):
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read().decode('utf-8', 'ignore')


def load(sid):
    page = get(URL % sid)
    gids = {n: g for n, g in re.findall(r'name: "((?:[^"\\]|\\.)*)", pageUrl: "[^"]*", gid: "(\d+)"', page)}

    def sheet(name):
        if name not in gids:
            sys.exit('в таблице нет листа «%s», есть: %s' % (name, ', '.join(gids)))
        t = Table()
        t.feed(get(URL % sid + '/sheet?headers=true&gid=' + gids[name]))
        return [r + [''] * (18 - len(r)) for r in t.rows if any(r)]
    return sheet


def num(s):
    m = re.match(r'^-?[\d\s\u00a0]+(?:,\d+)?', s or '')
    return float(re.sub(r'[\s\u00a0]', '', m.group(0)).replace(',', '.')) if m and re.search(r'\d', m.group(0)) else None


def pct(s):
    return num(s) if '%' in (s or '') else None


# Номер отделения из заголовка группы («Отделение 111 — …», «114.1 Станция…», «… (112) — КИПиА»)
DEP = [(r'пожарн\w* (насосн\w* )?станци', '101'), (r'112 и 114', '112'), (r'115 и 137', '115'), (r'123/124', '123/124'),
       (r'133/134', '133/134'), (r'эстакад', '116'), (r'общезаводск', '100')]


def dep_of(title):
    t = title.lower()
    for rx, d in DEP:
        if re.search(rx, t):
            return d
    m = re.search(r'(?<![\d.])(1[0-4]\d(?:\.1)?)(?![\d.]*\d)', title)
    return m.group(1) if m else None


# Наименования и статусы файла без опечаток
STATUS = {'Монтажные работы заверешены': 'Монтажные работы завершены', 'Монтажные работы не заверешны': 'Монтажные работы не завершены',
          'Необходимо произвести испытания': 'Необходимо провести испытания'}


def build(sid, date, notes):
    sheet = load(sid)
    total = sheet('ОБЩИЙ ПРОГРЕСС')
    disc = total[0][1:9]
    deps = [{'k': r[0], 'p': [pct(x) for x in r[1:9]], 't': pct(r[9])} for r in total[1:]]
    allp = deps.pop()

    eq, dep = [], None
    for r in sheet('Оборудование')[2:]:
        if not r[4]:
            dep = dep_of(r[1]) or dep
            continue
        q = [dep, r[1], r[2], r[3], pct(r[4]), STATUS.get(r[6], r[6])]
        eq.append(q + [r[7]] if notes and r[7] else q)

    pipe, dep, grp = [], None, ''
    for r in sheet('Сверка трубопроводов')[2:]:
        if not r[2]:
            dep = dep_of(r[1])
        elif r[2].startswith('линий'):
            grp = r[1]
        else:
            pipe.append([dep, grp, r[2], r[3], num(r[4]), num(r[6]), r[11], r[12], pct(r[13])])

    cab = []
    for name, net in (('Сверка кабелей электрика', 'e'), ('Сводка кабелей по КИПиА', 'k')):
        dep = None
        rows = sheet(name)
        start = [i for i, r in enumerate(rows) if r[4] == '№ кабеля'][-1] + 1
        for r in rows[start:]:
            if r[1] and not r[4]:
                d = dep_of(r[1])
                if re.match(r'(Отделени|Общезаводск|Кабели)', r[1]) and d:
                    dep = d
                own = re.search(r'\(отд\. ([\d./]+)\)', r[1])      # кабели, проложенные по факту: отделение — в заголовке подгруппы
                if own:
                    dep = own.group(1)
            elif r[4]:
                cab.append([dep, net, r[4], r[6], r[7], r[8], r[9], num(r[10]), r[13], r[14], pct(r[15])] + ([r[3]] if net == 'k' else []))

    work = []
    for name, i in (('Трубопроводы', 1), ('Электрика', 2), ('КИПиА', 3), ('Футеровка', 4), ('ВКиПТ', 5), ('ОВК', 6), ('АКЗ', 7)):
        dep = None
        for r in sheet(name):
            if r[1] and not r[2] and '%' in r[6]:
                dep = dep_of(r[1])
            elif dep and re.match(r'^\d+$', r[1]) and r[2]:
                work.append([dep, i, r[2], r[4], num(r[5]), pct(r[6])])

    d = {'date': date, 'disc': disc, 'dep': deps, 'all': allp, 'eq': eq, 'pipe': pipe, 'cab': cab, 'work': work}
    def body(v):
        return '[\n' + ',\n'.join(json.dumps(x, ensure_ascii=False, separators=(',', ':')) for x in v) + ']' if isinstance(v, list) and v and not isinstance(v[0], str) \
            else json.dumps(v, ensure_ascii=False)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('// Сгенерировано tools/build-montage.py из таблицы «Статус монтажа и график». Руками не править.\n'
                '// eq: отделение, позиция, название, количество, %, статус, примечание; pipe: отделение, группа, линия, среда, Ø, длина, статус, дата, %;\n'
                '// cab: отделение, сеть (e — электрика, k — КИП), № кабеля, откуда, куда, марка, сечение, длина, статус, дата, %, прибор; work: отделение, вид, работа, ед., объём, %\n'
                "(function(D){if(typeof module!=='undefined'&&module.exports)module.exports=D;else self.MONTAGE_DATA=D})({\n"
                + ',\n'.join('%s:%s' % (k, body(v)) for k, v in d.items()) + '});\n')
    print('оборудование %d, линии %d, кабели %d, работы %d, %d КБ' % (len(eq), len(pipe), len(cab), len(work), os.path.getsize(OUT) // 1024))
    for n, v in (('eq', eq), ('pipe', pipe), ('cab', cab), ('work', work)):
        c = {}
        for x in v:
            c[x[0]] = c.get(x[0], 0) + 1
        print(' ', n, c)


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != '--no-notes']
    if len(args) != 2:
        sys.exit(__doc__)
    build(args[0], args[1], '--no-notes' not in sys.argv)
