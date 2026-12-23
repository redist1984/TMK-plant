#!/usr/bin/env node
/*
 * Проверка вкладки «Пуск завода» в model.html: порядок, длительности и привязка
 * оборудования и потоков к этапам. Источники чисел — docs/pusk-3d.md.
 *
 *   node tools/startup-check.js            проверить (нужен Chrome, как для smoke)
 *   node tools/startup-check.js --print    ещё напечатать расписание
 */
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const END = '\n}\nstart();';

// model.html не отдаёт внутренности наружу — для проверки добавляем доступ в отдаваемую копию
function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((q, r) => {
      const url = decodeURIComponent(q.url.split('?')[0]);
      const file = path.join(ROOT, url);
      if (!file.startsWith(ROOT)) { r.writeHead(403); r.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { r.writeHead(404); r.end(); return; }
        let body = data;
        if (url === '/model.html') {
          const s = data.toString();
          const i = s.lastIndexOf(END);
          if (i < 0) throw new Error('model.html: не найден конец основного блока');
          body = s.slice(0, i) + '\nwindow.__SU={get SU(){return SU},get SUP(){return SUP},get SUo(){return SUo},' +
            'suApply,suSetMode,setStart,flowObjs,byTag,tagEvt,suKpi,SU_HEAT,SU_TURB,SU_WHY,SU_WHYU};' + s.slice(i);
        }
        r.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
        r.end(body);
      });
    }).listen(0, () => resolve(srv));
  });
}

// выполняется в странице: снимок расписания и состояний одного варианта пуска
function probe(mode) {
  const T = window.__SU;
  T.setStart(true); T.SU.play = false; T.suSetMode(mode);
  const o = T.SUo;
  const at = (t) => { T.SU.play = false; T.SU.t = t; T.suApply(); };
  const off = () => T.flowObjs.filter((f) => f.offIgn && f.rev > 0).length;
  const res = { mode, total: T.SUP.total, ev: T.SUP.EV.map((e) => ({ id: e.id, t0: e.t0, t1: e.t1 })) };
  res.unknown = Object.keys(T.byTag).filter((t) => !T.tagEvt(t) && !/^b|^EXT|^pool102$/.test(t));
  const ids = new Set(T.SUP.EV.map((e) => e.id));
  res.badFlow = T.flowObjs.filter((f) => !ids.has(f.ev)).length;
  // поток не должен появляться раньше начала своего этапа
  res.early = T.flowObjs.filter((f) => o[f.ev] && f.st0 < o[f.ev].t0 - 1e-6).length;
  res.noText = T.SUP.EV.filter((e) => !T.SU_WHY[e.id] || !T.SU_WHYU[e.id]).map((e) => e.id);
  res.tags = {};
  for (const t of ['FU-11201', 'SM-11202', 'SM-11203', 'EX-11201', 'TW-11101', 'VE-11101', '137-РУ-10 кВ', 'ST-11501', 'BO-11301']) {
    if (T.byTag[t]) res.tags[t] = T.tagEvt(t);
  }
  at(o.ign.t0 - 0.1); res.burnersBefore = off(); res.kpiReady = T.suKpi(o.ign.t0 - 0.01);
  at(o.ign.t0 + 0.1); res.burnersAfter = off();
  const h = o.h112.t0 + T.SU_HEAT.purge;
  res.fur = [10, 29, 30.5].map((d) => T.suKpi(h + d).fuT);
  at(T.SUP.total); res.dark = T.flowObjs.filter((f) => f.rev < 1 && !f.offIgn && !(o[f.ev] && o[f.ev].stop)).length;
  return res;
}

async function main() {
  let chromium;
  try { ({ chromium } = require('playwright-core')); } catch (e) {
    try { ({ chromium } = require('playwright')); } catch (e2) { console.error('Нет playwright-core: npm install'); process.exit(2); }
  }
  const srv = await serve();
  const opt = { args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
  if (process.env.CHROME_PATH) opt.executablePath = process.env.CHROME_PATH;
  const browser = await chromium.launch(opt).catch(() => chromium.launch({ ...opt, channel: 'chrome' }));
  const fail = [];
  const ok = (cond, text) => { console.log(`${cond ? '✓' : '✗'} ${text}`); if (!cond) fail.push(text); };
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://localhost:${srv.address().port}/model.html?q=low`, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => !!window.__SU, null, { timeout: 120000 });
    for (const mode of ['repair', 'cold']) {
      const r = await page.evaluate(probe, mode);
      const e = Object.fromEntries(r.ev.map((x) => [x.id, x]));
      const dur = (id) => e[id].t1 - e[id].t0;
      const after = (a, b) => e[a].t0 >= e[b].t1 - 1e-6;
      console.log(`\n${mode === 'repair' ? 'После ремонта' : 'С пустых ёмкостей'}: ${r.total.toFixed(1)} ч`);
      if (process.argv.includes('--print')) r.ev.forEach((x) => console.log(`  ${x.id.padEnd(8)} ${x.t0.toFixed(1)}–${x.t1.toFixed(1)}`));
      ok(!r.unknown.length, `у всего оборудования есть этап${r.unknown.length ? ': нет у ' + r.unknown.join(', ') : ''}`);
      ok(!r.badFlow && !r.early, `потоки привязаны к этапам и не раньше их начала (${r.badFlow}/${r.early})`);
      ok(!r.noText.length, `пояснения на русском и узбекском есть у каждого этапа ${r.noText.join(', ')}`);
      ok(after('m121', 'lsdist') && after('m121', 'so2'), 'сера плавится после прогрева и пуска промывки TW-11101');
      ok(after('h112', 'bl113') && after('h112', 'b114') && after('h112', 'ng'), 'печь греют после пуска воздуходувки, заполнения котла и подачи газа');
      ok(after('hc112', 'bl113'), 'катализатор греют после пуска воздуходувки');
      ok(['h112', 'hc112', 'v122', 'a113', 'b114'].every((x) => after('ign', x)), 'серу зажигают после разогрева, заполнения 122, 113 и котла');
      ok(after('t115', 'hus') && after('t115', 'oil115') && after('t115', 'w134'), 'турбину пускают после пара, масла и воды 134');
      ok(Math.abs(r.fur[0] - 220) < 2 && r.fur[1] === 600 && r.fur[2] === 600, `печь: 20 °C/ч до 600 °C и выдержка (${r.fur.join(', ')} °C)`);
      ok(r.kpiReady.fuT >= 900 && r.kpiReady.bed.every((x) => x >= 430), `перед серой печь ${r.kpiReady.fuT} °C, слои ${r.kpiReady.bed.join('/')} °C`);
      ok(dur('hc112') >= 6 + 33 && dur('t115') >= 5.3 + 4, `катализатор ${dur('hc112').toFixed(1)} ч, турбина ${dur('t115').toFixed(1)} ч — не быстрее документов`);
      ok(r.burnersBefore > 0 && r.burnersAfter === 0, `газовые горелки работают до серы и гаснут после (${r.burnersBefore} → ${r.burnersAfter})`);
      ok(r.dark === 0, `в конце пуска все потоки показаны (не показано ${r.dark})`);
      const want = { 'FU-11201': 'h112', 'SM-11202': 'h112', 'SM-11203': 'hc112', 'EX-11201': 'b114', 'TW-11101': 'so2', 'VE-11101': 'lsdist', 'ST-11501': 't115', 'BO-11301': 'bl113' };
      const wrong = Object.keys(want).filter((t) => r.tags[t] !== want[t]);
      ok(!wrong.length, `аппараты оживают на своём этапе ${wrong.map((t) => `${t}: ${r.tags[t]}`).join(', ')}`);
    }
    ok(!errors.length, `ошибок JS нет ${errors.slice(0, 3).join(' | ')}`);
  } finally { await browser.close(); srv.close(); }
  console.log(fail.length ? `\nПровалено: ${fail.length}` : '\nПуск завода: проверки пройдены');
  process.exit(fail.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
