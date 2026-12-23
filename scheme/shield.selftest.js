'use strict';
// Проверка щита DCS (scheme/shield-src.js): собран из текущего исходника тренажёра,
// в нём все экраны отделений и связь с вкладкой «Схемы».
const { execFileSync } = require('child_process');
const path = require('path'), GEN = path.join(__dirname, '..', 'tools', 'build-shield.js');
let bad = 0;
const ok = (name, cond, info) => { console.log((cond ? 'OK   ' : 'ПЛОХО ') + name + (info ? ' — ' + info : '')); if (!cond) bad++; };

// генератор и исходник щита лежат только в tmk-plant-next (этот репозиторий публичный): сборку сверяет он, остальное — здесь
if (!require('fs').existsSync(GEN)) console.log('—    сверка сборки с исходником: в tmk-plant-next');
else try {
  execFileSync(process.execPath, [GEN, '--check'], { stdio: 'pipe' });
  ok('shield-src.js собран из tools/trainer-src/trainer.html', true);
} catch (e) { ok('shield-src.js собран из tools/trainer-src/trainer.html', false, 'запустите node tools/build-shield.js'); }

const { HTML } = require('./shield-src.js');
ok('страница тренажёра целиком', HTML.startsWith('<') && HTML.includes('</html>'), (HTML.length / 1e6).toFixed(2) + ' МБ');
for (const k of ['SKL', 'SPS', 'RES', 'SPOGS', 'SSK', 'BOIL', 'DA', 'NTR', 'OA', 'SPT2', 'SPT', 'SMT', 'RPTK']) {
  ok('экран ' + k, new RegExp('\\b' + k + ':\\[').test(HTML));
}
ok('связь с вкладкой: команда go и сообщение ready', HTML.includes("__tmkShield === 'go'") && HTML.includes("__tmkShield: 'ready'"));
ok('свои вкладки и строка состояния тренажёра скрыты', HTML.includes('#stat,#tabs{display:none!important}'));

// правки по сверке тегов с проектом (tools/shield-audit.js) встроены в щит
const AUD = require('../tools/shield-audit.js');
const ILKD = require('../twin/interlocks.data.js');
const emb = JSON.parse(/const AUD = (\{.*?\});\n/.exec(HTML)[1]);
ok('сверка: переименования встроены', Object.keys(emb.rename).length === Object.keys(AUD.RENAME).length, Object.keys(emb.rename).length + ' позиций');
ok('сверка: проектный тег не совпадает с именем тренажёра', Object.entries(AUD.RENAME).every(([a, b]) => a !== b && b));
ok('сверка: одна позиция — одно действие', (() => { const all = [].concat(Object.keys(AUD.RENAME), Object.keys(AUD.UNTAG), Object.keys(AUD.DROP)); return new Set(all).size === all.length; })());
ok('сверка: убранные блокировки не переименовываются', Object.keys(AUD.DROP_ILK).every((id) => !AUD.ILK_TITLE[id] && !AUD.RENAME[id]));
ok('сверка: все 42 блокировки проекта на щите (замечание 11.11.2026)', emb.project.length === 42 && emb.project.every((p) => ILKD.items.some((x) => x.id === p.id) && p.causes.length && p.effects.length));
ok('сверка: блокировки проекта стоят на существующих экранах', emb.project.every((p) => p.screen === null || new RegExp('\\b' + p.screen + ':\\[').test(HTML)));
ok('сверка: B-OIL — блокировка проекта; I-12203 — блокировка проекта на экране «Резервуарный» вместо типовой CV_12203_ITL',
  ILKD.items.some((x) => x.id === AUD.RENAME.ITL_OILB) && AUD.PROJECT_ILK['I-12203'] === 'RES' && !!AUD.DROP_ILK.CV_12203_ITL);
ok('участок CSV-12203 по 3147-5G122-05: CIT-12203A/B до трёхходового клапана, два выхода, возврат SC-12219',
  HTML.includes('SC-12221 → подземный бак 111') && HTML.includes('SC-12219') && HTML.includes("VINV = { 'CSV-12203': true }"));
ok('расхождения документов (PT-11401, TE-11106, TE-11107): тревога отключена (решение 11.11.2026), в панели пояснение', Object.keys(emb.docConflict).length === 3 && HTML.includes('tmkdoc') && HTML.includes('!AUD.docConflict[t]'));
ok('SC-PP-12201A у насоса PP-12201A', HTML.includes("vbox('SIC_12201A', 1490, 323, 70)"));

// блокировки без логической схемы проекта: логика перепроверена (review3, решение владельца 10.11.2026)
ok('ITL_CV12101A/B: вход — неисправность YA-CV-12101A/B из местного шкафа, у каждой источник',
  emb.ilkLogic.ITL_CV12101A.in.length === 1 && /YA-CV-12101A/.test(emb.ilkLogic.ITL_CV12101A.in[0][0]) && emb.ilkLogic.ITL_CV12101A.src
  && emb.ilkAdd.ITL_CV12101B && emb.ilkAdd.ITL_CV12101B.out[0] === 'CV-12101B' && /YA-CV-12101B/.test(emb.ilkAdd.ITL_CV12101B.in[0][0]));
ok('ITL_FU13501: уровень, факел и загазованность GTA-13501, пометка «по аналогии»',
  emb.ilkLogic.ITL_FU13501.in.length === 3 && emb.ilkLogic.ITL_FU13501.in.some((x) => /GTA-13501/.test(x[0])) && /по аналогии/.test(emb.ilkTitle.ITL_FU13501));
ok('новая блокировка тренажёра не совпадает с проектной и с убранной', Object.keys(AUD.ILK_ADD).every((id) => !AUD.DROP_ILK[id] && !ILKD.items.some((x) => x.id === id)));
ok('сработавшая блокировка щита держит механизм: модель не пускает его до сброса', HTML.includes('!(d.run[id] && held(id))'));

ok('лицевая панель оператора: шкала с уставками, лампа, блокировки', HTML.includes('function plate(') && HTML.includes('tmklamp') && HTML.includes('faceTag = function'));

// карта отделений приложения → экраны щита (scheme.html) ссылается только на существующие экраны
const fs = require('fs');
const page = fs.readFileSync(path.join(__dirname, '..', 'scheme.html'), 'utf8');
const m = /const SHIELD_SCREENS = (\{[^;]+\});/.exec(page);
ok('в scheme.html есть карта SHIELD_SCREENS', !!m);
if (m) {
  const map = Function('return ' + m[1])();
  const all = [].concat(...Object.values(map));
  ok('карта ссылается только на экраны тренажёра', all.every((k) => new RegExp('\\b' + k + ':\\[').test(HTML)), all.join(', '));
  ok('у каждого из 13 экранов есть отделение', new Set(all).size === 13, new Set(all).size + ' экранов');
}
ok('числа модели, уставки DCS, окна и масштаб в связи', ["'vals'", "'lim'", "'pane'", "'zoom'", "'motor'"].every((x) => HTML.includes('__tmkShield === ' + x) || HTML.includes('__tmkShield: ' + x)));
ok('разбивка 1…6 окон в scheme.html', /const SPLITS = \[1, 2, 3, 4, 6\]/.test(page) && page.includes('id="shieldGrid"'));

// привязка позиций щита к модели (scheme/shield-bind.js) по тегам DCS
const B = require('./shield-bind.js');
const instr = JSON.parse(fs.readFileSync(path.join(__dirname, 'dept-all.json'), 'utf8')).instr;
const tags = [...HTML.matchAll(/\b([A-Z][A-Za-z0-9_.]+):\['([^']*)',\d/g)].map((x) => [x[1], x[2]]);
// поля термопар слоёв (TE_11229B_1) тренажёр собирает в цикле — в тексте их нет, добавляем образец
if (!tags.some((t) => t[0] === 'TE_11229B_1')) tags.push(['TE_11229B_1', '°C']);
for (const x of HTML.matchAll(/vbox\('([A-Z][A-Za-z0-9_.]+)'/g)) if (!tags.some((t) => t[0] === x[1])) tags.push([x[1], '']);
const { bind, skipped } = B.build(tags, instr);
ok('позиции тренажёра прочитаны из TAGS', tags.length > 300, tags.length + ' позиций');
ok('привязано к модели больше 150 позиций', Object.keys(bind).length > 150, Object.keys(bind).length + ' привязано, ' + Object.keys(skipped).length + ' без модели');
const eq = (pos, tag, k) => bind[pos] && bind[pos].tag === tag && Math.abs(bind[pos].k - k) < 1e-12;
ok('PI_11202 → PT-11202 (кПа)', eq('PI_11202', 'PT-11202', 1));
ok('TIC_11205A → TE-11205A/B', eq('TIC_11205A', 'TE-11205A/B', 1));
ok('TE_11229B_1 → TE-11229A/B (номер слоя, «_1» — точка по высоте)', eq('TE_11229B_1', 'TE-11229A/B', 1));
ok('FI_11301: нм³/ч → кнм³/ч', eq('FI_11301', 'FT-11301', 1e-3));
ok('FICQ_11202: расход серы в т/ч из потока PFD 50', bind.FICQ_11202 && bind.FICQ_11202.key === 'pfd:50:t_h');
ok('pH не путается с давлением: PHT_11301 → PHT-11301', eq('PHT_11301', 'PHT-11301', 1));
ok('прибор не путается с насосом того же номера (PT_11504 ≠ PP-11504, А)', !bind.PT_11504 || bind.PT_11504.tag === 'PT-11504');
const sig = require('../twin/dcs-signals.data.js').signals;
const lim = B.limits(bind, sig);
ok('уставки тревог из таблицы DCS: TE-11106 H = 175 °C', !bind.TI_11106 || lim.TI_11106[1] === 175);
ok('уставки DCS: уровень LT-12201A LL 720 / HH 11160 мм', !bind.LT_12201A || (lim.LT_12201A[2] === 720 && lim.LT_12201A[3] === 11160));
const v = B.values({ A: { key: 'x', k: 2 }, B: { key: 'y', k: 1 } }, (k) => (k === 'x' ? 3 : null));
ok('значения: множитель единиц и «нет данных» = null', v.A === 6 && v.B === null);

// замечания владельца к щиту (10.11.2026): tools/shield-audit.js → DRAW, ADD_TAGS
const AUDS = require('../tools/shield-audit.js');
const shown = HTML.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/[^\n]*/g, '$1');
ok('1. грейферного крана нет: путей крана и строк LR-12102A/B на складе нет', !HTML.includes('() => X.cr); FL([[1330') && !HTML.includes("'LR-12102A', 'LR-12102B'];") );
ok('2. поле тока у механизмов с сигналом тока DCS', HTML.includes('tmkcur') && /"current":\["AG-11101A"/.test(HTML) && HTML.includes('паспорта двигателя'));
ok('3. подложка чертежа убирается на всех экранах, склад тоже', /const UNDER = new Set\(\[[A-Z0-9_, ]*OA_EQ/.test(HTML) && /new Set\(\[[^\]]*SKL_EQ/.test(HTML) && /new Set\(\[[^\]]*SKL_PIPES/.test(HTML) && !HTML.includes('cutCrane'));
ok('шапка щита: своей шапки у экранов нет, кнопки и строка тревог — сообщениями', HTML.includes('#top{display:none!important}') && HTML.includes("d.__tmkShield === 'btn'") && HTML.includes("__tmkShield: 'alm'") && !HTML.includes('#main{top:63px'));
ok('шапка щита в «Схемах»: строка состояния, закрепление, выбор запоминается', page.includes('id="shBar"') && page.includes("'tmk.shield.hdr'") && page.includes('function placeBars()') && ['bTr', 'bIl', 'bInfo', 'bAl', 'bAck', 'bIns'].every((b) => page.includes('data-b="' + b + '"')));
ok('НТР: врезки «Дымоудаление» нет', !HTML.includes('Дымоудаление: котёл'));
ok('РПТК: автопуска PP-12303 по уровню нет (уставок в проекте нет)', !HTML.includes('по уровню LIA-12304') && !/авто по LIA[-_]12304/.test(HTML));
ok('РПТК: узел налива по P&ID 3147-5G123-03 — перемычка A–B, C и D от PP-12302A/B, без типовых 150 м³/ч', HTML.includes("valve('HV_LAB'") && HTML.includes('qC = () => VALVE.HV_LC > 1') && !HTML.includes("150 * VALVE['HV_L'"));
ok('РПТК: ручные задвижки налива идут в модель и обратно', HTML.includes("__tmkShield: 'mvalve'") && HTML.includes('d.mv'));
ok('строка событий — всплывающая, над полосой блокировок', HTML.includes('logFit') && HTML.includes('#log:empty'));
ok('склад: позиции PILE нет, механизмы по 2 в колонку, штабели и конвейер — свои элементы', !HTML.includes("vbox('PILE'") && HTML.includes('const x = 260 + Math.floor(i / 2) * 330, y = 850 + (i % 2) * 44;') && HTML.includes('хвостовой и приводной барабаны') && !HTML.includes('poly([[785, 975]'));
ok('4. выключателя «типовые» нет, прочерков вместо чисел нет', !page.includes('id="typBtn"') && !HTML.includes("b.t.textContent = '—'"));
ok('4. мигание тревоги не гасит поле', HTML.includes('@keyframes tmkblk'));
ok('5. колонки уровня от показаний модели', HTML.includes('function live()') && HTML.includes("tank = function") && HTML.includes('_lvl: [\'LIC_11301\''));
ok('6. анализатор на трубе — 5 величин', ['AIA_11304', 'AIA_11304B', 'AIA_11304C', 'AIA_11304P', 'AIA_11304T'].every((t) => HTML.includes("['" + t + "', 4560")));
const b6 = B.build([['AIA_11304P', 'кПа'], ['AIA_11304T', '°C']], instr).bind;
ok('6. давление и температура на трубе привязаны к AIA-11304-P/T', b6.AIA_11304P && b6.AIA_11304P.tag === 'AIA-11304-P' && b6.AIA_11304T && b6.AIA_11304T.tag === 'AIA-11304-T');
ok('7. слова «тренажёр» на экранах щита нет', !/[Тт]ренаж/.test(shown.replace(/^'use strict';[\s\S]*?const HTML/, '')));
ok('8–9. состояние механизмов и задание лент — из модели приложения', HTML.includes('d.run') && HTML.includes("__tmkShield: 'sp'") && page.includes("d.__tmkShield === 'sp'"));

ok('11.11.2026: все 42 блокировки проекта на экранах щита', Object.keys(AUDS.PROJECT_ILK).length >= 42 && ['F-1', 'B-PROC', 'I-108A', 'T-17', 'T-16', 'T-12'].every((k) => AUDS.PROJECT_ILK[k]));
ok('11.11.2026: «Перечень блокировок» — одно окно, кнопка перепривязана', HTML.includes('Перечень блокировок') && HTML.includes("getElementById('bIl').onclick = ilList"));
ok('11.11.2026: ручной ввод на щите идёт в модель приложения', HTML.includes("__tmkShield: 'force'") && HTML.includes("__tmkShield: 'unforce'") && HTML.includes("__tmkShield: 'pidsp'") && page.includes("d.__tmkShield === 'force'") && page.includes("d.__tmkShield === 'pidsp'"));
ok('11.11.2026: подписи не налезают — declutter, «долива масла» HV_6105 на СМТ нет', HTML.includes('function declutter') && !HTML.includes("valve('HV_6105'"));
ok('11.11.2026: HV_OUT_A/B от резервуаров, газ экономайзеров до колонн', HTML.includes('[[405, 275], [355, 275]') && HTML.includes('[2950, 935], [2900, 935]]'));
ok('12.11.2026: звукового сигнала тревог нет, кнопки «звук» нет', HTML.includes('function beep(){ return;') && !page.includes('data-b="bMute"'));
console.log(bad ? '\nЕсть расхождения: ' + bad : '\nЩит DCS собран и связан со «Схемами».');
process.exit(bad ? 1 : 0);
