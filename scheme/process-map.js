// «Ход процесса»: обзор завода на одном экране и отделения по ходу потока (выбор владельца 23.12.2026, A + C).
// Порядок аппаратов — по направлениям линий dept-*.json (P&ID/PFD); числа — только приборы таблицы DCS,
// которые считает модель. Своих чисел здесь нет: нет значения в модели — «нет данных».
// Работает в Node (проверка) и в браузере.
(function (root) {
'use strict';

/* Аппарат ряда: [теги, название, показания, опции].
   Показание: 'ТЕГ' | ['ТЕГ', 'подпись'] | { key, unit, label } — ключ модели без карточки прибора.
   Опции: run — механизмы (состояние «в работе»); go — переход в отделение; p — прибор точки профиля
   (по умолчанию первое показание, p:null — точки нет); up/dn — что входит (in) и выходит (out) сверху и снизу. */
const lvl = (t) => ({ key: 'level:' + t, unit: 'мм', label: 'уровень', level: t });
/* Расчёт двойника (twin/heat.js, process/live.js): ключи calc:* отдаёт makeAllSim в scheme.html */
const calc = (k, unit, label) => ({ key: 'calc:' + k, unit, label, calc: 1 });
const inn = (m, label, val) => ({ m, label, val, dir: 'in' });
const out = (m, label, val) => ({ m, label, val, dir: 'out' });

/* Отделение: строки экрана; в строке один или несколько рядов. profile — подпись графика под рядом. */
const DEPT = {
  '111': [
    [{ m: 'sulfur', title: 'Сера: от весов до склада', profile: 'Температура серы по пути, °C', n: [
      [['CV-12101A', 'CV-12101B'], 'Весы и подача', [['WT-12101A', 'лента A'], ['WT-12101B', 'лента B']], { p: null }],
      [['TK-11101A', 'TK-11101B'], 'Плавление', [['TE-11101A', 'ванна A'], ['TE-11101B', 'ванна B']], { dn: inn('steamlp', 'пар на обогрев', 'FT-11101') }],
      [['TK-11102'], 'Бак 1-й ступени', ['TE-11102A', lvl('LT-11101')]],
      [['PP-11101A', 'PP-11101B'], 'Насосы 1-й ступени', [], { run: ['PP-11101A', 'PP-11101B'] }],
      [['FR-11101A', 'FR-11101B'], 'Фильтры 1-й ступени', ['PT-11102A', 'PT-11102B'], { p: null }],
      [['TK-11103'], 'Бак 2-й ступени', ['TE-11104A', lvl('LT-11103')]],
      [['PP-11102A', 'PP-11102B'], 'Насосы 2-й ступени', [], { run: ['PP-11102A', 'PP-11102B'] }],
      [['FR-11102'], 'Фильтр 2-й ступени', ['PT-11103'], { p: null }],
      [['TK-11105'], 'Промежуточный бак', ['TE-11105A', lvl('LT-11104')]],
      [['PP-11104A', 'PP-11104B'], 'Насосы на склад', ['PT-11101'], { run: ['PP-11104A', 'PP-11104B'], p: null }],
      [[], 'Склад серы', [], { go: '122' }],
    ] }],
    [{ m: 'gas', title: 'Газы от баков: очистка и выброс', n: [
      [['TK-11101A'], 'Газ от баков серы', []],
      [['TW-11101'], 'Башня промывки', ['PHT-11101', ['FT-11103', 'орошение'], lvl('LT-11106')]],
      [['BO-11101'], 'Вентилятор', [], { run: ['BO-11101'] }],
      [['SK-11101'], 'Выхлопная труба', []],
    ] }, { m: 'condensate', title: 'Конденсат', n: [
      [['VE-11101'], 'Бак конденсата', ['TE-11108', ['CT-11101', 'проводимость'], lvl('LT-11105')]],
      [['PP-11105A', 'PP-11105B'], 'Насосы конденсата', [], { run: ['PP-11105A', 'PP-11105B'] }],
      [[], 'Возврат конденсата', []],
    ] }],
  ],
  '112': [
    [{ m: 'gas', title: 'Газ: от печи до 1-й абсорбции', profile: 'Температура газа по пути, °C', n: [
      [['FU-11201'], 'Печь', ['TE-11205A/B', calc('burn', 'МВт', 'тепло')], { up: inn('sulfur', 'сера', 'FT-11202'), dn: inn('air', 'сухой воздух', 'PT-11201') }],
      [['EX-11201'], 'Котёл', ['TE-11206', calc('steam', 'т/ч', 'пар')], { dn: out('steam', 'пар в барабан') }],
      [['XX-11201'], 'Обвод котла', ['TE-11207']],
      [['RE-11201'], 'Слой 1', ['TE-11208'], { cat: 1 }],
      [['EX-11202'], 'Перегреватель 1B', ['TE-11209'], { dn: out('steam', 'греет пар') }],
      [['RE-11201'], 'Слой 2', ['TE-11210'], { cat: 1 }],
      [['EX-11203'], 'Теплообменник горячий', ['TE-11211'], { dn: out('gas', 'греет газ слоя 4') }],
      [['RE-11201'], 'Слой 3', ['TE-11212'], { cat: 1 }],
      [['EX-11204'], 'Теплообменник холодный', ['TE-11213'], { dn: out('gas', 'греет газ слоя 4') }],
      [['EX-11205'], 'Экономайзер 3A', ['TE-11214'], { dn: out('water', 'греет воду') }],
      [[], '1-я абсорбция', [], { go: '113' }],
    ] }],
    [{ m: 'gas', title: 'Газ: возврат на слой 4 и 2-я абсорбция', profile: 'Температура газа по пути, °C', n: [
      [[], '1-я абсорбция', [['TE-11215', 'газ']], { go: '113' }],
      [['EX-11204'], 'Теплообменник холодный', ['TE-11216']],
      [['EX-11203'], 'Теплообменник горячий', ['TE-11217']],
      [['RE-11201'], 'Слой 4', ['TE-11219', calc('conv', '%', 'конверсия')], { cat: 1 }],
      [['EX-11206'], 'Перегреватель 4A', [], { dn: out('steam', 'греет пар') }],
      [['EX-11207'], 'Экономайзер 4A', ['TE-11220'], { dn: out('water', 'греет воду') }],
      [[], '2-я абсорбция', [], { go: '113' }],
    ] }],
  ],
  '113': [
    [{ m: 'air', title: 'Воздух: сушка и подача в печь', n: [
      [['SM-11301'], 'Фильтр воздуха', ['TE-11301']],
      [['TW-11301'], 'Сушильная башня', ['TE-11302'], { dn: inn('acid', 'кислота', 'FT-11302') }],
      [['BO-11301'], 'Воздуходувка', ['TE-11303', 'PT-11304'], { run: ['BO-11301'] }],
      [[], 'Печь', [['FT-11301', 'воздух']], { go: '112' }],
    ] }, { m: 'gas', title: 'Газ: две абсорбции и очистка', n: [
      [[], 'Конвертер, слой 3', [], { go: '112' }],
      [['TW-11302'], '1-я абсорбция', ['TE-11304', 'PT-11306', calc('so3a1', 'т/ч', 'SO₃')], { dn: inn('acid', 'кислота', 'FT-11303') }],
      [[], 'Конвертер, слой 4', [], { go: '112' }],
      [['TW-11303'], '2-я абсорбция', ['TE-11305', 'PT-11308', calc('so3a2', 'т/ч', 'SO₃')], { dn: inn('acid', 'кислота', 'FT-11304') }],
      [['TW-11304'], 'Щелочная очистка', []],
      [['SK-11301'], 'Выхлопная труба', [['AIA-11304-SO2', 'SO₂'], ['AIA-11304-O2', 'O₂']]],
    ] }],
    [{ m: 'acid', title: 'Кислота на сушку', n: [
      [['VE-11301'], 'Общий бак', [['TE-11312', 'кислота'], ['LT-11301', 'уровень']]],
      [['PP-11301'], 'Насос сушки', [], { run: ['PP-11301'] }],
      [['EX-11301'], 'Холодильник', ['TE-11313', ['AT-11301', 'H₂SO₄']], { dn: out('water', 'вода', 'TE-11321') }],
      [['TW-11301'], 'Сушильная башня', [['TE-11307', 'внизу']]],
    ] }, { m: 'acid', title: 'Кислота на 1-ю абсорбцию', n: [
      [['VE-11301'], 'Общий бак', [['TE-11314', 'кислота']]],
      [['PP-11302'], 'Насос 1-й абсорбции', [], { run: ['PP-11302'] }],
      [['EX-11302', 'EX-11303'], 'Холодильники', ['TE-11315', 'TE-11317'], { dn: out('water', 'вода', 'TE-11322') }],
      [['TW-11302'], '1-я абсорбция', [['TE-11309', 'внизу']]],
    ] }],
    [{ m: 'acid', title: 'Кислота на 2-ю абсорбцию', n: [
      [['VE-11301'], 'Общий бак', [['TE-11318', 'кислота']]],
      [['PP-11303'], 'Насос 2-й абсорбции', [], { run: ['PP-11303'] }],
      [['EX-11304'], 'Холодильник', ['TE-11319', ['AT-11302', 'H₂SO₄']], { dn: out('water', 'вода', 'TE-11324') }],
      [['TW-11303'], '2-я абсорбция', [['TE-11311', 'внизу']]],
    ] }, { m: 'acid', title: 'Готовая кислота', n: [
      [['VE-11302'], 'Ёмкость готовой', [['TE-11320', 'кислота'], ['LT-11302', 'уровень']]],
      [['PP-11304A', 'PP-11304B'], 'Насосы готовой', [], { run: ['PP-11304A', 'PP-11304B'] }],
      [['EX-11305'], 'Холодильник готовой', ['TE-11329', ['AT-11303', 'H₂SO₄']], { dn: out('water', 'вода', 'TE-11325') }],
      [[], 'Склад кислоты', [['FT-11305', 'кислота']], { go: '123' }],
    ] }],
  ],
  '114': [
    [{ m: 'water', title: 'Вода и пар: от деаэратора до турбины', profile: 'Температура воды и пара по пути, °C', n: [
      [[], 'Подогрев воды', ['TE-114.153'], { go: '113' }],
      [['DA-114.101'], 'Деаэратор', ['TE-114.152', ['LT-114.151A,B', 'уровень'], ['FT-114.152', 'приход']], { dn: inn('steamlp', 'пар', 'FT-114.151') }],
      [['PP-114.101A', 'PP-114.101B'], 'Питательные насосы', ['PT-114.153'], { run: ['PP-114.101A', 'PP-114.101B'], p: null }],
      [['EX-11205', 'EX-11207'], 'Экономайзеры 3A и 4A', ['TE-11403', 'TE-11404'], { dn: inn('gas', 'тепло газа') }],
      [['EX-11201'], 'Барабан котла', ['PT-11405', ['TE-11405', 'вода']], { p: 'TE-11405', dn: inn('gas', 'тепло газа') }],
      [['EX-11206'], 'Перегреватель 4A', ['TE-11406'], { m: 'steam', dn: inn('gas', 'тепло газа') }],
      [['XX-11401'], 'Пароохладитель № 1', ['TE-11408'], { m: 'steam' }],
      [['EX-11202'], 'Перегреватель 1B', ['TE-11409'], { m: 'steam', dn: inn('gas', 'тепло газа') }],
      [['XX-11402'], 'Пароохладитель № 2', ['TE-11410'], { m: 'steam' }],
      [['XX-11403'], 'Коллектор пара', ['PT-11407', ['FT-11404', 'пар']], { p: null, m: 'steam' }],
      [[], 'Турбина', [], { go: '115', m: 'steam' }],
    ] }],
    [{ m: 'water', title: 'Продувка котла', n: [
      [['EX-11201'], 'Барабан котла', [['PT-11405', 'давление']]],
      [['VE-11401'], 'Непрерывная продувка', [['LT-11402', 'уровень']]],
      [['VE-11402'], 'Периодическая продувка', []],
      [['VE-11403'], 'Дренажный отстойник', [['LT-11403', 'уровень']]],
      [['PP-11402'], 'Дренажный насос', []],
    ] }],
  ],
  '115': [
    [{ m: 'steam', title: 'Пар на турбину', n: [
      [[], 'Коллектор пара', [], { go: '114' }],
      [['ST-11501'], 'Турбина', [['FT-11501', 'пар'], 'PT-11501', 'TE-11501']],
      [['HG-11501'], 'Генератор', [['HG-11501', 'обороты'], calc('power', 'МВт', 'мощность')], { m: 'shaft' }],
    ] }, { m: 'steamlp', title: 'Отбор пара 0,8 МПа', n: [
      [['ST-11501'], 'Отбор турбины', ['PT-11503', 'TE-11503']],
      [['XX-11503'], 'Охладитель отбора', ['TE-11504']],
      [[], 'Пар НД потребителям', [['FT-11502', 'пар']]],
    ] }],
    [{ m: 'steamlp', title: 'Отработанный пар и конденсат', n: [
      [['ST-11501'], 'Выхлоп турбины', ['TE2140']],
      [['EX-11501'], 'Конденсатор', [['TIE2203', 'вода вход'], ['TIE2204', 'вода выход']], { dn: inn('water', 'оборотная вода') }],
      [['PP-11501A', 'PP-11501B'], 'Конденсатные насосы', [], { run: ['PP-11501A', 'PP-11501B'], m: 'condensate' }],
      [['EX-11503'], 'Охладитель уплотнений', [], { m: 'condensate' }],
      [[], 'Возврат конденсата', [], { m: 'condensate' }],
    ] }, { m: 'oil', title: 'Масло турбины', n: [
      [['TK-11504'], 'Масляный бак', []],
      [['PP-11505'], 'Масляный насос AC', []],
      [['EX-11504AB'], 'Маслоохладители', []],
      [['FR-11503'], 'Фильтр масла', []],
      [['ST-11501'], 'Подшипники', []],
    ] }],
  ],
  '122': [
    [{ m: 'sulfur', title: 'Жидкая сера: склад и подача в печь', n: [
      [[], 'Плавление серы', [], { go: '111' }],
      [['VE-12201'], 'Резервуар серы', [['LT-12201A', 'уровень'], 'TE-12202'], { dn: inn('steamlp', 'пар на обогрев', 'FT-12201') }],
      [['VE-12202'], 'Бак очищенной серы', [['LT-12202', 'уровень'], 'TE-12205']],
      [['PP-12201A', 'PP-12201B'], 'Насосы серы', [], { run: ['PP-12201A', 'PP-12201B'] }],
      [[], 'Печь', [], { go: '112' }],
    ] }],
    [{ m: 'condensate', title: 'Конденсат от обогрева', n: [
      [['VE-12201'], 'Змеевики резервуара', [['TE-12204', 'пар']]],
      [['VE-12203'], 'Конденсатный бак', ['TE-12207', ['LT-12203', 'уровень']]],
      [['PP-12202A', 'PP-12202B'], 'Конденсатные насосы', [], { run: ['PP-12202A', 'PP-12202B'] }],
      [[], 'Возврат конденсата', []],
    ] }],
  ],
  '123': [
    [{ m: 'acid', title: 'Кислота: хранение и налив насосами PP-12301', n: [
      [[], 'Готовая кислота', [], { go: '113' }],
      [['VE-12301A', 'VE-12301B'], 'Резервуары кислоты', [['LT-12301A', 'бак A'], ['LT-12301B', 'бак B']]],
      [['PP-12301A', 'PP-12301B'], 'Насосы подачи', [], { run: ['PP-12301A', 'PP-12301B'] }],
      [['SM-12301A', 'SM-12301B'], 'Налив A и B', [['FT-12301A', 'линия A'], ['FT-12301B', 'линия B']]],
    ] }],
    [{ m: 'acid', title: 'Налив насосами PP-12302', n: [
      [['VE-12302'], 'Подземный резервуар', [['LT-12303', 'уровень']]],
      [['PP-12302A', 'PP-12302B'], 'Насосы разгрузки', [], { run: ['PP-12302A', 'PP-12302B'] }],
      [['SM-12301C', 'SM-12301D'], 'Налив C и D', [['FT-12301C', 'линия C'], ['FT-12301D', 'линия D']]],
    ] }, { m: 'water', title: 'Сточные воды', n: [
      [['VE-12303'], 'Резервуар стоков', [['LT-12304', 'уровень']]],
      [['PP-12303'], 'Насос стоков', [], { run: ['PP-12303'] }],
    ] }],
  ],
  '131': [
    [{ m: 'water', title: 'Вода: от сырой до производственной', n: [
      [['Резервуар сырой воды'], 'Резервуар сырой воды', [['LT-13101', 'уровень'], { key: 'tag:FT-13101', unit: 'м³/ч', label: 'приход', tag: 'FT-13101', cyc: 1 }]],
      [['PP-13101A', 'PP-13101B'], 'Насосы сырой воды', [['FT-13102', 'расход']], { run: ['PP-13101A', 'PP-13101B'] }],
      [['Теплообменник'], 'Теплообменник', [], { dn: inn('steamlp', 'пар') }],
      [['Смеситель'], 'Смеситель', [], { dn: inn('alkali', 'реагенты') }],
      [['Водоочиститель'], 'Водоочиститель', [], { dn: out('solid', 'осадок') }],
      [['Резервуар произв. воды'], 'Резервуар произв. воды', [['LT-13102', 'уровень']]],
      [['PP-13102A', 'PP-13102B'], 'Насосы произв. воды', [], { run: ['PP-13102A', 'PP-13102B'] }],
      [[], 'Вода потребителям', [['FT-13103', 'расход']]],
    ] }],
  ],
  '132': [
    [{ m: 'water', title: 'Очистка и обратный осмос', n: [
      [['Бак сырой воды'], 'Бак сырой воды', []],
      [['Насосы сырой воды'], 'Насосы сырой воды', []],
      [['Дисковые фильтры'], 'Дисковые фильтры', []],
      [['Мешочные фильтры'], 'Мешочные фильтры', []],
      [['Ультрафильтрация'], 'Ультрафильтрация', []],
      [['Бак ультрафильтрата'], 'Бак ультрафильтрата', []],
      [['Насосы подачи RO'], 'Насосы подачи RO', []],
      [['Фильтры тонкой очистки'], 'Фильтры тонкой очистки', []],
      [['Насосы ВД'], 'Насосы ВД', []],
      [['Обратный осмос'], 'Обратный осмос', []],
    ] }],
    [{ m: 'water', title: 'Обессоливание и подача', n: [
      [['Декарбонизаторы'], 'Декарбонизаторы', []],
      [['Бак пермеата'], 'Бак пермеата', []],
      [['Насосы ФСД'], 'Насосы ФСД', []],
      [['ФСД 1#', 'ФСД 2#', 'ФСД 3#'], 'Фильтры ФСД', []],
      [['Бак обессоленной воды'], 'Бак обессоленной воды', []],
      [['Насосы обессол. воды'], 'Насосы обессол. воды', []],
      [[], 'Подогрев воды', [], { go: '113' }],
    ] }],
  ],
  '133': cw('133', '113', 'Холодильники кислоты'),
  '134': cw('134', '115', 'Конденсатор турбины'),
  '135': [
    [{ m: 'water', title: 'Вода и пар', n: [
      [['VE-13503'], 'Бак воды', []],
      [['PP-13501A', 'PP-13501B'], 'Питательные насосы', [['FIT-13502', 'вода']], { run: ['PP-13501A', 'PP-13501B'] }],
      [['Экономайзер'], 'Экономайзер', []],
      [['FU-13501'], 'Пусковой котёл', ['PI-13502', ['LIT-13501A', 'уровень']]],
      [[], 'Пар потребителям', [['FIT-13503', 'пар']], { m: 'steamlp' }],
    ] }],
    [{ m: 'gas', title: 'Топливо и дымовые газы', n: [
      [['Газовая группа горелки'], 'Газовая группа', [['FIT-13501', 'газ']]],
      [['XX-13501'], 'Горелка', [], { run: ['XX-13501'] }],
      [['FU-13501'], 'Пусковой котёл', []],
      [['Экономайзер'], 'Экономайзер', []],
      [['SK-13501'], 'Дымовая труба', []],
    ] }],
  ],
  '136': [
    [{ m: 'air', title: 'Воздух для приборов', n: [
      [['CO-13601A', 'CO-13601B'], 'Компрессоры', [], { run: ['CO-13601A', 'CO-13601B'] }],
      [['XX-13601'], 'Первичный фильтр', []],
      [['XX-13602'], 'Фильтр тонкой очистки', []],
      [['DR-13601A', 'DR-13601B'], 'Осушители', []],
      [['XX-13603'], 'Сверхтонкий фильтр', []],
      [['VE-13602'], 'Ресивер приборного воздуха', ['PT-13602']],
      [[], 'Приборы и клапаны', []],
    ] }],
    [{ m: 'air', title: 'Технологический воздух', n: [
      [['XX-13601'], 'Первичный фильтр', []],
      [['VE-13601'], 'Ресивер сжатого воздуха', ['PT-13601']],
      [[], 'Воздух потребителям', []],
    ] }],
  ],
};
/** Оборотная вода 133/134: одна и та же схема */
function cw(c, go, user) {
  const p = (x) => x + '-' + c;
  return [
    [{ m: 'water', title: 'Оборотная вода по кругу', n: [
      [[], user, [], { go }],
      [[p('CT') + '01A', p('CT') + '01B'], 'Градирни', [['TE-' + c + '02', 'горячая'], 'PT-' + c + '03']],
      [['Бассейн градирен'], 'Бассейн', [['LT-' + c + '01', 'уровень']],
        { dn: inn('water', 'подпитка', { key: 'tag:FT-' + c + '01', unit: 'м³/ч', tag: 'FT-' + c + '01', cyc: 1 }) }],
      [[p('PP') + '01A', p('PP') + '01B', p('PP') + '01C'], 'Насосы', ['PT-' + c + '02'], { run: [p('PP') + '01A', p('PP') + '01B', p('PP') + '01C'] }],
      [[], user, [['FT-' + c + '02', 'вода'], 'TE-' + c + '01'], { go }],
    ] }],
    [{ m: 'water', title: 'Очистка части воды', n: [
      [[], 'Обратная вода', []],
      [[p('SM') + '01A', p('SM') + '01B'], 'Бесклапанные фильтры', [['FT-' + c + '03', 'расход']]],
      [['Бассейн градирен'], 'Бассейн', []],
    ] }],
  ];
}

/* Обзор завода, 1600 × 900. Блок: [код, x, y, w, h, среда, название, показания, опции] */
const ALL = {
  w: 1600, h: 860,
  blocks: [
    ['111', 40, 80, 200, 150, 'sulfur', 'Плавление серы', [{ key: 'melt.sulfur', unit: 'т/ч', label: 'сера' }, ['TE-11101A', 'ванна'], lvl('LT-11101')]],
    ['122', 290, 80, 190, 150, 'sulfur', 'Склад серы', [['LT-12201A', 'запас'], ['TE-12202', 'сера']], { run: ['PP-12201A', 'PP-12201B'] }],
    ['112', 530, 80, 190, 150, 'gas', 'Печь', [['TE-11205A/B', 'газ'], ['FT-11202', 'сера'], calc('burn', 'МВт', 'тепло')]],
    ['112', 780, 80, 190, 150, 'steam', 'Котёл', [['TE-11206', 'газ после'], ['PT-11405', 'барабан'], calc('steam', 'т/ч', 'пар')], { also: '114' }],
    ['112', 1030, 80, 200, 150, 'gas', 'Конвертер', [['TE-11208', 'слой 1'], ['TE-11210', 'слой 2'], ['TE-11212', 'слой 3'], ['TE-11219', 'слой 4'], calc('conv', '%', 'конверсия')]],
    ['113', 1290, 80, 250, 150, 'acid', 'Абсорбция', [['TE-11304', 'после 1-й'], ['TE-11305', 'после 2-й'], calc('so3', 'т/ч', 'SO₃ в кислоту')], { run: ['PP-11302', 'PP-11303'] }],
    ['113', 500, 350, 220, 118, 'air', 'Осушка и дутьё', [['FT-11301', 'воздух'], ['PT-11304', 'напор']], { run: ['BO-11301', 'PP-11301'] }],
    ['115', 780, 350, 220, 118, 'steam', 'Турбина', [['FT-11501', 'пар'], ['PT-11503', 'отбор'], calc('power', 'МВт', 'мощность')], { run: ['ST-11501'], noRun: 1 }],
    ['123', 1290, 350, 250, 118, 'acid', 'Склад кислоты', [['LT-12301A', 'бак A'], ['LT-12301B', 'бак B']]],
    ['131', 60, 570, 190, 82, 'water', 'Вода завода', [['FT-13103', 'расход']]],
    ['132', 270, 570, 200, 82, 'water', 'Обессоливание', []],
    ['114', 490, 570, 220, 82, 'water', 'Деаэратор', [['FT-11401', 'расход'], ['TE-114.152', 'вода']], { run: ['PP-114.101A', 'PP-114.101B', 'PP-11305A', 'PP-11305B'], noRun: 1 }],
    ['134', 780, 570, 220, 82, 'water', 'Градирня турбины', [['FT-13402', 'вода']], { run: ['PP-13401A', 'PP-13401B', 'PP-13401C'], noRun: 1 }],
    ['136', 1020, 570, 200, 82, 'air', 'Воздух КИП', [['PT-13602', 'давление']], { run: ['CO-13601A', 'CO-13601B'], noRun: 1 }],
    ['133', 1290, 570, 230, 82, 'water', 'Градирня кислоты', [['FT-13302', 'вода']], { run: ['PP-13301A', 'PP-13301B', 'PP-13301C'], noRun: 1 }],
    ['135', 60, 350, 190, 82, 'steamlp', 'Пусковой котёл', [['FIT-13503', 'пар']], { idle: 1 }],
  ],
  // [среда, толщина, точки, ключ расхода, [подпись, x, y, якорь], тег показания]
  links: [
    ['sulfur', 8, [[240, 150], [290, 150]], { key: 'melt.sulfur' }],
    ['sulfur', 8, [[480, 150], [530, 150]], 'FT-11202'],
    // газ после котла — по давлению: при разогреве печи дымовые газы уходят в атмосферу до конвертера, воздух при этом идёт
    ['gas', 10, [[720, 150], [780, 150]], 'FT-11301'],
    ['gas', 10, [[970, 150], [1030, 150]], 'PT-11204'],
    ['gas', 10, [[1230, 150], [1290, 150]], 'PT-11216'],
    ['gas', 6, [[1095, 230], [1095, 268], [1135, 268], [1135, 230]], 'PT-11214', ['через 1-ю абсорбцию', 1115, 288, 'middle']],
    ['gas', 6, [[1400, 80], [1400, 34]], 'AIA-11304-F', ['в трубу: SO₂', 1386, 52, 'end'], 'AIA-11304-SO2'],
    ['air', 7, [[620, 350], [620, 230]], 'FT-11301', ['сухой воздух', 634, 262, 'start']],
    ['steam', 9, [[875, 230], [875, 350]], 'FT-11501', ['пар', 890, 256, 'start'], 'PT-11501'],
    ['steamlp', 5, [[780, 430], [752, 430], [752, 300], [140, 300], [140, 230]], 'FT-11501', ['пар отбора на плавление серы', 160, 290, 'start']],
    ['acid', 9, [[1415, 230], [1415, 350]], 'FT-11305', ['готовая кислота', 1400, 322, 'end'], 'FT-11305'],
    ['shaft', 5, [[1000, 400], [1050, 400]], 'FT-11501', ['электроэнергия', 1060, 405, 'start']],
    ['water', 4, [[250, 611], [270, 611]], null],
    ['water', 5, [[470, 611], [490, 611]], null],
    ['water', 6, [[600, 570], [600, 500], [766, 500], [766, 200], [780, 200]], 'FT-11401', ['питательная вода', 612, 490, 'start']],
    ['water', 6, [[890, 570], [890, 468]], 'FT-13402', ['охлаждение конденсатора', 904, 520, 'start']],
    ['water', 6, [[1520, 611], [1572, 611], [1572, 150], [1540, 150]], 'FT-13302', ['охлаждение кислоты', 1560, 520, 'end']],
  ],
  zone: [40, 530, 1520, 140, 'Вода и воздух для всего завода'],
};

/* Режим «Тепло»: стрелки в мегаваттах. Ключи calc:q* — calcOf в scheme.html: тепло реакций и пара — twin/heat.js,
   тепло оборотной воды — расход и нагрев по приборам 133 и 134. */
const HEAT = {
  // блок обзора (название) → подпись и ключ
  blocks: { 'Печь': ['горение серы', 'burn'], 'Конвертер': ['тепло конверсии', 'qconv'], 'Котёл': ['в пар', 'qsteam'], 'Турбина': ['в сеть', 'power'],
    'Плавление серы': ['с паром отбора', 'qext'], 'Абсорбция': ['тепло кислоты', 'qacid'], 'Градирня турбины': ['в воздух', 'qcond'], 'Градирня кислоты': ['в воздух', 'qacid'] },
  // [среда, точки, ключ, x, y, якорь]
  links: [
    ['gas', [[720, 155], [780, 155]], 'burn'],
    ['gas', [[1030, 155], [970, 155]], 'qconv'],
    ['steam', [[875, 230], [875, 350]], 'qsteam', 905, 300, 'start'],
    ['steamlp', [[780, 430], [752, 430], [752, 300], [140, 300], [140, 230]], 'qext', 440, 286, 'middle'],
    ['shaft', [[1000, 400], [1080, 400]], 'power', 1092, 405, 'start'],
    ['water', [[890, 468], [890, 570]], 'qcond', 920, 516, 'start'],
    ['acid', [[1540, 155], [1572, 155], [1572, 611], [1520, 611]], 'qacid', 1550, 516, 'end'],
  ],
};
function drawHeat(ctx) {
  const P = painter(ctx), q = (k) => read(calc(k, 'МВт', ''), ctx), W = (v) => +(2 + Math.max(0, v) * 0.4).toFixed(1);
  let body = '<rect class="pmzone" x="' + ALL.zone[0] + '" y="' + ALL.zone[1] + '" width="' + ALL.zone[2] + '" height="' + ALL.zone[3] + '" rx="12"/>' + P.text(ALL.zone[0] + 20, ALL.zone[1] + 26, P.t(ALL.zone[4]), 'pmrow');
  for (const [m, pts, k, x, y, a] of HEAT.links) {
    const v = q(k);
    body += P.arrow(pts, m, W(v.v || 0), v.v > 0.05);
    if (x) body += P.text(x, y, P.valTxt(v), 'pmval', a);
  }
  for (const [code, x, y, w, h, m, name] of ALL.blocks) {
    const c = HEAT.blocks[name], v = c && q(c[1]);
    body += '<g class="unit pmnode' + (c ? '' : ' idle') + '" data-go="' + code + '"><title>' + esc(P.t('Открыть отделение') + ' ' + code) + '</title><rect class="pmbox" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="9"/>'
      + '<rect x="' + x + '" y="' + (y + 8) + '" width="6" height="' + (h - 16) + '" rx="3" fill="' + P.col(m) + '"/>' + P.text(x + 16, y + 23, P.t(name), 'pmname' + (P.t(name).length * 8.6 > w - 60 ? ' nar' : '')) + P.text(x + w - 12, y + 22, code, 'pmcode', 'end')
      + (c ? P.text(x + 16, y + 48, P.t(c[0]), 'pmlbl') + P.text(x + w - 12, y + (h > 100 ? 80 : 70), P.valTxt(v), 'pmval big' + (v.dev ? ' dev' : ''), 'end') : '') + '</g>';
  }
  const b = q('burn').v, c = q('qconv').v, st = q('qsteam').v, pw = q('power').v, sum = (b || 0) + (c || 0);
  const pct = (v) => (sum > 0.05 && v != null ? ' (' + Math.round(v / sum * 100) + ' %)' : '');
  const mw = (k) => P.valTxt(q(k));
  body += strip(P, 700, ALL.w, { own: { head: P.t('Куда уходит тепло серы'), lines: [
    ['Реакции дали', [fmt(sum, 'МВт') + ' ' + P.t('МВт') + ':', P.t('горение серы') + ' ' + mw('burn') + ',', P.t('тепло конверсии') + ' ' + mw('qconv')], ' '],
    ['Из них:', [P.t('в пар') + ' ' + mw('qsteam') + pct(st), P.t('в сеть') + ' ' + mw('power') + pct(pw)], ' · '],
    ['Тепло пара считается от питательной воды 135 °C, тепло воды — по её расходу и нагреву, поэтому стрелки не складываются в точный баланс.', [], ''],
  ] } }, 4);
  return { w: ALL.w, h: ALL.h, svg: body };
}

/* ---- расчёт состояния ------------------------------------------------------ */
/** Порог отклонения от проекта: температура — 3 %, остальное — 5 %; уровни не сравниваются (ёмкости живут сами) */
const BAND = { 'PT-13601': 0.15, 'PT-13602': 0.15 };   // давление ходит между пуском и разгрузкой компрессора (twin/air.js)
function deviates(v, ref, unit, tag) {
  if (typeof v !== 'number' || typeof ref !== 'number' || unit === 'мм') return false;
  const d = Math.abs(v - ref);
  if (d < 1e-6) return false;
  return !ref || d / Math.abs(ref) > (BAND[tag] || (unit === '°C' ? 0.03 : 0.05));
}
const digits = (v, unit) => { const a = Math.abs(v); return unit === '°C' ? 0 : a >= 100 ? 0 : a >= 10 ? 1 : 2; };
function fmt(v, unit) {
  if (Math.abs(v) < 0.005) return '0';
  const s = v.toFixed(digits(v, unit)).replace('.', ',');
  return s.replace(/^(-?\d+)(?=$|,)/, (m) => m.length < 5 ? m : m.replace(/\B(?=(\d{3})+$)/g, '\u00a0'));
}
/** Показание: значение, проект, отклонение. ctx: { get, ref, instr(tag), forced(key) } */
function read(d, ctx) {
  const o = typeof d === 'string' ? { tag: d } : Array.isArray(d) ? { tag: d[0], label: d[1] } : Object.assign({}, d);
  if (!o.key) { const it = ctx.instr(o.tag); o.key = it ? it.value : null; o.unit = it ? it.unit || '' : ''; }
  const v = o.key ? ctx.get(o.key) : null, r = o.key ? ctx.ref(o.key) : null;
  o.v = typeof v === 'number' && isFinite(v) ? v : null;
  o.asm = !!(o.key && ctx.asm && ctx.asm(o.key));     // допущение (twin/assume.js)
  o.r = typeof r === 'number' && isFinite(r) ? r : null;
  o.dev = o.v != null && !o.cyc && deviates(o.v, o.r, o.unit, o.tag);
  o.bad = !!(o.tag && ctx.alarm(o.tag));
  return o;
}
function runState(list, ctx) {
  const on = list.filter((t) => ctx.run(t)), ref = list.filter((t) => ctx.refRun(t));
  return { on, stopped: ref.filter((t) => on.indexOf(t) < 0), lost: ref.length > 0 && !on.length, idle: !ref.length && !on.length };
}
function nodeState(vals, run) {
  if (vals.some((v) => v.bad) || (run && run.lost)) return 'bad';
  return vals.some((v) => v.dev) || (run && run.stopped.length) ? 'dev' : '';
}

/* ---- рисунок --------------------------------------------------------------- */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const GROUP = { condensate: 'water', oil: 'sulfur', shaft: 'solid' };

function painter(ctx) {
  const t = ctx.tr || ((s) => s), col = (m) => ctx.colors[GROUP[m] || m] || '#7C8683';
  const text = (x, y, s, cls, a) => '<text x="' + x + '" y="' + y + '" class="' + cls + '"' + (a ? ' text-anchor="' + a + '"' : '') + '>' + esc(s) + '</text>';
  /** Стрелка: последняя точка — остриё. Толщина — по расходу к проектному, движение идёт, пока поток есть */
  function arrow(pts, m, w, on, cls) {
    const c = col(m), n = pts.length, a = pts[n - 2], b = pts[n - 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, hl = 13, hw = Math.max(7, w * 0.95);
    const e = [b[0] - ux * hl, b[1] - uy * hl];
    const d = 'M' + pts.slice(0, -1).map((p) => p.join(',')).join('L') + 'L' + e.join(',');
    return '<g class="pmflow' + (on ? '' : ' off') + (cls || '') + '"><path d="' + d + '" fill="none" stroke="' + c + '" stroke-width="' + w + '" stroke-linejoin="round"/>'
      + '<path class="pmdash" d="' + d + '" fill="none" stroke-width="' + Math.max(1.6, w * 0.28).toFixed(1) + '"/>'
      + '<path d="M' + b.join(',') + 'L' + [e[0] - uy * hw, e[1] + ux * hw].map((q) => q.toFixed(1)).join(',') + 'L'
      + [e[0] + uy * hw, e[1] - ux * hw].map((q) => q.toFixed(1)).join(',') + 'Z" fill="' + c + '"/></g>';
  }
  const valAttr = (v) => (v.level ? ' data-level="' + esc(v.level) + '"' : v.tag ? ' data-instr="' + esc(v.tag) + '"' : '');
  const refName = t(ctx.refName || 'проект');
  const pair = (v) => ctx.two && v.v != null && v.r != null;
  const both = (v) => (pair(v) ? fmt(v.v, v.unit) + ' | ' + fmt(v.r, v.unit) + ' ' + t(v.unit) : valTxt(v));
  const valTxt = (v) => (v.v == null ? t('нет данных') : (v.asm ? '≈ ' : '') + fmt(v.v, v.unit) + ' ' + t(v.unit));
  const valCls = (v) => 'pmval' + (v.v == null ? ' none' : v.bad ? ' bad' : v.dev ? ' dev' : v.calc ? ' calc' : '');
  const tip = (v) => '<title>' + esc((v.tag || v.level || (v.calc ? t('расчёт двойника') : '')) + (v.r != null && v.v != null ? ' · ' + refName + ' ' + fmt(v.r, v.unit) + ' ' + t(v.unit) : '')) + '</title>';
  const runTxt = (r) => (r.idle ? t('в резерве') : r.lost ? t('остановлено') : r.stopped.length ? t('стоит') + ' ' + r.stopped.join(', ') : t('в работе'));
  return { t, col, text, arrow, valAttr, valTxt, both, refName, valCls, tip, runTxt };
}
/** Две строки названия по словам */
function wrap2(s, max) {
  if (s.length <= max) return [s];
  const w = s.split(' '); let a = '';
  while (w.length > 1 && (a + ' ' + w[0]).trim().length <= max) a = (a + ' ' + w.shift()).trim();
  if (!a) a = w.shift();
  const b = w.join(' ');
  return b ? [a, b.length > max + 1 ? b.slice(0, max) + '…' : b] : [a];
}
/** Перечень в несколько строк: части переносятся целиком, лишнее — «…» */
function flowText(head, items, sep, w, rows) {
  const max = Math.floor((w - 120) / 8.3), out = []; let cur = head, used = 0;
  for (const it of items) {
    const add = (used ? sep : ' ') + it;
    if ((cur + add).length > max) { if (out.length + 1 >= rows) { cur += ' …'; break; } out.push(cur); cur = it; } else cur += add;
    used++;
  }
  out.push(cur);
  return out;
}
/** Строка «что изменено → что отклонилось»: части переносятся целиком */
function strip(P, y, w, info, rows) {
  if (info.own) {
    let g = '<g class="pmstrip ' + (info.own.cls || '') + '"><rect x="' + (rows > 3 ? 40 : X0) + '" y="' + y + '" width="' + (w - 40 - (rows > 3 ? 40 : X0)) + '" height="' + (42 + rows * 22) + '" rx="10"/>'
      + P.text((rows > 3 ? 40 : X0) + 20, y + 28, info.own.head, 'pmhead');
    let yy = y + 54;
    for (const [head, items, sep] of info.own.lines) for (const q of flowText(P.t(head), items, sep, w, items === info.own.lines[info.own.lines.length - 1][1] ? rows - info.own.lines.length + 1 : 1)) { g += P.text((rows > 3 ? 40 : X0) + 20, yy, q, 'pmmsg'); yy += 22; }
    return g + '</g>';
  }
  const calm = !info.causes.length && !info.effects.length && !info.bad;
  const sx = rows > 3 ? 40 : X0;
  let h = '<g class="pmstrip' + (info.bad ? ' bad' : calm ? '' : ' dev') + '"><rect x="' + sx + '" y="' + y + '" width="' + (w - 40 - sx) + '" height="' + (42 + rows * 22) + '" rx="10"/>';
  const line = (yy, head, items, sep) => {
    const out = flowText(head, items, sep, w, 2);
    out.forEach((q, i) => { h += P.text(sx + 20, yy + i * 22, q, 'pmmsg'); });
    return out.length;
  };
  if (calm) {
    h += P.text(sx + 20, y + 28, P.t('Проектный режим'), 'pmhead') + P.text(sx + 20, y + 54, P.t('Если изменить подачу, воздух или остановить насос, здесь появятся причина и последствия по ходу процесса.'), 'pmmsg');
  } else {
    h += P.text(sx + 20, y + 28, P.t(info.bad ? 'Есть авария' : 'Режим отличается от проекта'), 'pmhead');
    const k = line(y + 54, P.t('Изменено:'), info.causes.length ? info.causes : [P.t('ничего, завод возвращается к проекту')], ' · ');
    line(y + 54 + k * 22, P.t('Последствия:'), info.effects.length ? info.effects : [P.t('пока нет')], ' → ');
  }
  return h + '</g>';
}

function drawAll(ctx) {
  const P = painter(ctx), effects = [];
  let bad = !!ctx.anyAlarm, body = '';
  // строка блока: размер числа и подписи по ширине; пара, которая не помещается, — без единицы (она есть в подсказке)
  const row = (v, x, yy, w) => {
    const lab = P.t(v.label || ''); let s = P.both(v), c = '', n = '';
    const fits = (k, m) => lab.length * m + s.length * k <= w - 34;
    if (!fits(9.4, 7.2)) { n = ' nar'; if (!fits(9.4, 5.9)) { c = ' sm'; if (!fits(8.2, 5.9)) { c = ' xs'; if (!fits(7, 5.9) && ctx.two) s = s.replace(/ [^ |]+$/, ''); } } }
    return P.text(x + 16, yy, lab, 'pmlbl' + n) + P.text(x + w - 12, yy, s, P.valCls(v) + c, 'end');
  };
  const states = ALL.blocks.map(([code, x, y, w, h, m, name, vals, o]) => {
    o = o || {};
    const vs = vals.map((v) => read(v, ctx)), run = o.run ? runState(o.run, ctx) : null, st = nodeState(vs, run);
    if (st === 'bad') bad = true;
    if (st) {
      const v = vs.find((q) => q.bad || q.dev);
      effects.push(P.t(name) + (v && v.v != null ? ' ' + P.valTxt(v) + (v.r != null ? ' (' + P.refName + ' ' + fmt(v.r, v.unit) + ')' : '') : ': ' + P.runTxt(run)));
    }
    const idle = o.idle && !vs.some((q) => q.v);
    let g = '<g class="unit pmnode' + (st ? ' st-' + st : '') + (idle ? ' idle' : '') + '" data-go="' + code + '"><title>' + esc(P.t('Открыть отделение') + ' ' + code) + '</title>'
      + '<rect class="pmbox" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="9"/><rect x="' + x + '" y="' + (y + 8) + '" width="6" height="' + (h - 16) + '" rx="3" fill="' + P.col(m) + '"/>'
      + P.text(x + 16, y + 23, P.t(name), 'pmname' + (P.t(name).length * 8.6 > w - 28 - (o.also ? 64 : 32) ? ' nar' : '')) + P.text(x + w - 12, y + 22, code + (o.also ? '·' + o.also : ''), 'pmcode', 'end');
    const step = vs.length > 4 ? 21 : 23; let yy = y + (vs.length > 4 ? 45 : 48);
    if (idle) g += P.text(x + 16, yy, P.t('в резерве'), 'pmlbl');
    else {
      // остановка важнее последнего числа, если на обе строки нет места
      const stop = run && run.stopped.length > 0, show = stop && vs.length > 1 && yy + step * vs.length > y + h - 5 ? vs.slice(0, -1) : vs;
      show.forEach((v) => { g += '<g class="pmv"' + P.valAttr(v) + '>' + P.tip(v) + row(v, x, yy, w) + '</g>'; yy += step; });
      if (!vs.length && !run) g += P.text(x + 16, yy, P.t('приборов в DCS нет'), 'pmlbl');
      if (run && (!o.noRun || stop)) g += P.text(x + 16, yy, (o.noRun ? '' : P.t('насосы') + ': ') + P.runTxt(run), 'pmlbl' + (run.stopped.length ? ' bad' : ''));
    }
    return g + '</g>';
  });
  const [zx, zy, zw, zh, zt] = ALL.zone;
  body += '<rect class="pmzone" x="' + zx + '" y="' + zy + '" width="' + zw + '" height="' + zh + '" rx="12"/>' + P.text(zx + 20, zy + 26, P.t(zt), 'pmrow');
  for (const [m, w, pts, f, lab, tag] of ALL.links) {
    const v = f ? read(f, ctx) : null, k = v && v.v != null && v.r ? Math.max(0, Math.min(1.3, v.v / v.r)) : 1;
    body += P.arrow(pts, m, +(w * (0.35 + 0.65 * k)).toFixed(1), k > 0.01);
    if (lab) {
      const q = tag ? read(tag, ctx) : null;
      body += '<g class="pmv"' + (q ? P.valAttr(q) : '') + '>' + P.text(lab[1], lab[2], P.t(lab[0]) + (q ? ' ' + P.valTxt(q) : ''), 'pmlink' + (q && (q.bad || q.dev) ? ' dev' : ''), lab[3]) + '</g>';
    }
  }
  body += states.join('');
  body += strip(P, 700, ALL.w, { causes: ctx.causes(), effects, bad, own: ctx.own ? ctx.own(effects) : null }, 4);
  return { w: ALL.w, h: ALL.h, svg: body };
}

const NODE_H = 102, X0 = 70;
function drawDept(code, ctx) {
  const P = painter(ctx), W = 1600, effects = [], seen = {};
  let y = 40, bad = !!ctx.anyAlarm, body = '';
  for (const rows of DEPT[code]) {
    const gapR = 46, total = rows.reduce((s, r) => s + r.n.length, 0), unit = (W - X0 - 40 - gapR * (rows.length - 1)) / total;
    const up = rows.some((r) => r.n.some((n) => n[3] && n[3].up)), dn = rows.some((r) => r.n.some((n) => n[3] && n[3].dn));
    const yb = y + 34 + (up ? 52 : 0), yE = yb + NODE_H;
    let x0 = X0, chartH = 0;
    for (const r of rows) {
      const arrowW = unit < 160 ? 24 : 40, step = Math.min(unit, 300), bw = step - arrowW, pts = [];
      body += '<rect x="' + x0 + '" y="' + (y + 5) + '" width="16" height="16" rx="4" fill="' + P.col(r.m) + '"/>' + P.text(x0 + 24, y + 18, P.t(r.title), 'pmrow');
      // насосы ряда стоят — ряд не течёт
      const still = r.n.some((n) => { const q = n[3] && n[3].run ? runState(n[3].run, ctx) : null; return q && (q.lost || q.idle); })
        || (!!r.profile && ctx.get('tag:FT-11301') === 0);          // воздуходувка стоит — газ не идёт
      r.n.forEach(([tags, name, vals, o], i) => {
        o = o || {};
        const x = +(x0 + i * step).toFixed(1), cx = +(x + bw / 2).toFixed(1), m = o.m || r.m;
        const vs = vals.map((v) => read(v, ctx)), run = o.run ? runState(o.run, ctx) : null, st = nodeState(vs, run);
        if (st === 'bad') bad = true;
        if (st && !seen[name]) {
          seen[name] = 1;
          const v = vs.find((q) => q.bad || q.dev);
          effects.push(P.t(name) + (v && v.v != null ? ' ' + P.valTxt(v) + (v.r != null ? ' (' + P.refName + ' ' + fmt(v.r, v.unit) + ')' : '') : ': ' + P.runTxt(run)));
        }
        if (i) body += P.arrow([[+(x - arrowW).toFixed(1), yb + NODE_H / 2], [x, yb + NODE_H / 2]], m, 8, !still && !vs.some((v) => v.v === 0 && /\/ч$/.test(v.unit) && !v.cyc));
        for (const [side, s] of [['up', o.up], ['dn', o.dn]]) {
          if (!s) continue;
          const a = side === 'up' ? [cx, yb - 40] : [cx, yE + 34], b = [cx, side === 'up' ? yb : yE], q = s.val ? read(s.val, ctx) : null;
          body += P.arrow(s.dir === 'in' ? [a, b] : [b, a], s.m, 6, !(q && q.v === 0) && !(still && r.profile));
          const lx = side === 'up' ? cx + 14 : cx, ly = side === 'up' ? yb - 22 : yE + 50;
          body += '<g class="pmv"' + (q ? P.valAttr(q) : '') + '>' + P.text(lx, ly, P.t(s.label), 'pmside', side === 'up' ? '' : 'middle')
            + (q ? P.text(lx, ly + 17, P.valTxt(q), P.valCls(q) + ' sm', side === 'up' ? '' : 'middle') : '') + '</g>';
        }
        const kind = ctx.kind(tags[0]);
        body += '<g class="unit pmnode' + (st ? ' st-' + st : '') + (o.go ? ' go' : '') + (o.cat ? ' cat' : '') + '"'
          + (o.go ? ' data-go="' + o.go + '"' : tags.length ? ' data-tag="' + esc(tags[0]) + '" data-kind="' + kind + '"' : ' data-kind="none"') + '><title>' + esc(tags.join(', ') || P.t(name)) + '</title>'
          + '<rect class="pmbox" x="' + x + '" y="' + yb + '" width="' + bw.toFixed(1) + '" height="' + NODE_H + '" rx="9"/>';
        // длинное слово в узкой карточке — мельче шрифтом, а не за рамку
        const nar = Math.max.apply(null, P.t(name).split(' ').map((q) => q.length)) * 8.7 > bw - 4;
        const nm = wrap2(P.t(name), Math.max(9, Math.floor((bw - 4) / (nar ? 7.1 : 8.7))));
        nm.forEach((s, j) => { body += P.text(cx, yb + 20 + j * 16, s, 'pmname' + (nar ? ' nar' : ''), 'middle'); });
        let yy = yb + (nm.length > 1 ? 57 : 46);
        if (o.go) { body += P.text(cx, yy, P.t('отд.') + ' ' + o.go + ' ›', 'pmcode', 'middle'); yy += 20; }
        else if (tags.length && !vs.length && !run && /^[A-Z]/.test(tags[0])) { body += P.text(cx, yy, tags.length > 1 ? tags[0] + '…' : tags[0], 'pmlbl', 'middle'); }
        vs.slice(0, 3).forEach((v, j) => {
          const s = P.both(v), lab = v.label ? P.t(v.label) + ' ' : '', lb = lab.length * 7.6 + s.length * 9.5 < bw - 6 ? lab : '';
          body += '<g class="pmv"' + P.valAttr(v) + '>' + P.tip(v) + '<text x="' + cx + '" y="' + yy + '" text-anchor="middle" class="' + P.valCls(v) + (s.length * 8.4 > bw ? ' xs' : j || s.length * 9.6 > bw ? ' sm' : '') + '">'
            + (lb ? '<tspan class="pmlbl">' + esc(lb) + '</tspan>' : '') + esc(s) + '</text></g>';
          yy += 19;
        });
        if (run) body += P.text(cx, yy, P.runTxt(run), 'pmlbl' + (run.stopped.length ? ' bad' : ''), 'middle');
        body += '</g>';
        if (r.profile && o.p !== null) {
          const pv = o.p ? read(o.p, ctx) : vs[0];
          if (pv && (pv.v != null || pv.r != null)) pts.push([cx, pv]);
        }
      });
      if (r.profile && pts.length > 2) { chartH = 146; body += chart(P, x0, yE + (dn ? 76 : 14), step * r.n.length - arrowW, chartH - 14, r.profile, pts); }
      x0 += (rows.length > 1 ? unit : step) * r.n.length + gapR;
    }
    y = yE + (dn ? 76 : 14) + chartH + 12;
  }
  body += strip(P, y, W, { causes: ctx.causes(), effects, bad, own: ctx.own ? ctx.own(effects) : null }, 3);
  return { w: W, h: y + 118, svg: body };
}
/** Профиль по пути: сплошная — сейчас, пунктир — проект; точки стоят под своими аппаратами */
function chart(P, x, y, w, h, title, pts) {
  const all = []; pts.forEach(([, v]) => { if (v.v != null) all.push(v.v); if (v.r != null) all.push(v.r); });
  let lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
  const pad = Math.max(10, (hi - lo) * 0.12); lo -= pad; hi += pad;
  const top = y + 42, bot = y + h - 10, Y = (v) => +(bot - (v - lo) / (hi - lo) * (bot - top)).toFixed(1);
  const path = (k) => { let d = ''; pts.forEach(([cx, v]) => { if (v[k] != null) d += (d ? 'L' : 'M') + cx + ',' + Y(v[k]); }); return d; };
  let g = '<g class="pmchart"><rect class="pmcbox" x="' + x + '" y="' + y + '" width="' + w.toFixed(1) + '" height="' + h + '" rx="9"/>' + P.text(x + 14, y + 20, P.t(title), 'pmrow')
    + '<path class="pmnow" d="M' + (x + w - 250) + ',' + (y + 16) + 'h26"/>' + P.text(x + w - 218, y + 20, P.t('сейчас'), 'pmlbl')
    + '<path class="pmref" d="M' + (x + w - 140) + ',' + (y + 16) + 'h26"/>' + P.text(x + w - 108, y + 20, P.refName, 'pmlbl')
    + '<path class="pmref" d="' + path('r') + '"/><path class="pmnow" d="' + path('v') + '"/>';
  pts.forEach(([cx, v]) => {
    if (v.v == null) return;
    const up = v.r == null || v.v >= v.r - 0.5, yy = Y(v.v);
    g += '<circle class="pmdot' + (v.dev ? ' dev' : '') + '" cx="' + cx + '" cy="' + yy + '" r="4.5"/>' + P.text(cx, up || yy > bot - 16 ? yy - 9 : yy + 19, fmt(v.v, v.unit), 'pmnum' + (v.dev ? ' dev' : ''), 'middle');
  });
  return g + '</g>';
}

function draw(code, ctx) { return code === 'all' && ctx.heat ? drawHeat(ctx) : code === 'all' ? drawAll(ctx) : DEPT[code] ? drawDept(code, ctx) : null; }
/** Все надписи и привязки — для проверки и перевода */
function contents(code) {
  const tags = [], units = [], text = [], keys = [];
  const val = (v) => { const o = typeof v === 'string' ? { tag: v } : Array.isArray(v) ? { tag: v[0], label: v[1] } : v; if (o.label) text.push(o.label); if (o.tag) tags.push(o.tag); else if (o.key) keys.push(o.key); };
  if (code === 'all') {
    ALL.blocks.forEach((b) => { text.push(b[6]); b[7].forEach(val); units.push(...((b[8] || {}).run || [])); });
    ALL.links.forEach((l) => { if (l[3]) val(l[3]); if (l[4]) text.push(l[4][0]); if (l[5]) tags.push(l[5]); });
    text.push(ALL.zone[4]);
  } else {
    DEPT[code].forEach((rows) => rows.forEach((r) => {
      text.push(r.title); if (r.profile) text.push(r.profile);
      r.n.forEach(([tg, name, vals, o]) => {
        o = o || {}; text.push(name); units.push(...tg, ...(o.run || [])); vals.forEach(val); if (o.p) tags.push(o.p);
        [o.up, o.dn].forEach((s) => { if (s) { text.push(s.label); if (s.val) val(s.val); } });
      });
    }));
  }
  return { tags, units, text, keys };
}
/** Всё, что вид читает из модели: по этому списку записываются кадры перемотки и учебной аварии */
function wanted() {
  const tags = new Set(), keys = new Set(), units = new Set();
  for (const c of API.codes()) { const k = contents(c); k.tags.forEach((t) => tags.add(t)); k.keys.forEach((t) => keys.add(t)); k.units.forEach((t) => units.add(t)); }
  HEAT.links.forEach((l) => keys.add('calc:' + l[2]));
  return { tags: [...tags], keys: [...keys], units: [...units] };
}
const UI = ['нет данных', 'проект', 'сейчас', 'в резерве', 'остановлено', 'стоит', 'в работе', 'насосы', 'отд.', 'Открыть отделение', 'приборов в DCS нет',
  'Проектный режим', 'Если изменить подачу, воздух или остановить насос, здесь появятся причина и последствия по ходу процесса.', 'Есть авария',
  'Режим отличается от проекта', 'Изменено:', 'Последствия:', 'ничего, завод возвращается к проекту', 'пока нет',
  'подача серы', 'воздух', 'ручной ввод', 'остановлен', 'пущен', 'задание', 'расчёт двойника',
  'горение серы', 'тепло конверсии', 'в пар', 'в сеть', 'с паром отбора', 'тепло кислоты', 'в воздух', 'Куда уходит тепло серы', 'Реакции дали', 'Из них:',
  'Тепло пара считается от питательной воды 135 °C, тепло воды — по её расходу и нагреву, поэтому стрелки не складываются в точный баланс.'];

const API = { draw, contents, wanted, HEAT, codes: () => ['all'].concat(Object.keys(DEPT)), DEPT, ALL, UI, deviates, fmt };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.TmkProcessMap = API;
})(typeof self !== 'undefined' ? self : this);
