// Проверка отчёта о монтаже: данные полны, правила состояний, сверка с 3D-моделью (кабели, линии)
'use strict';
const assert=require('assert'),fs=require('fs'),path=require('path'),M=require('./montage.js'),D=M.D;
let n=0;const ok=(name,f)=>{f();n++;console.log('✔ '+name)};
const deps=new Set(D.dep.map(d=>d.k));
ok('сводка: 15 отделений, 8 видов работ, проценты 0…100',()=>{assert.equal(D.dep.length,15);assert.equal(D.disc.length,8);
  D.dep.concat(D.all).forEach(d=>{assert.equal(d.p.length,8);d.p.concat(d.t).forEach(v=>assert(v===null||v>=0&&v<=100))})});
ok('каждая строка относится к отделению сводки',()=>[D.eq,D.pipe,D.cab,D.work].forEach(a=>a.forEach(r=>assert(deps.has(M.home(r[0])),JSON.stringify(r)))));
ok('у каждой строки есть процент',()=>{D.eq.forEach(r=>assert.equal(typeof r[4],'number',r[1]));D.pipe.forEach(r=>assert.equal(typeof r[8],'number',r[2]));D.cab.forEach(r=>assert.equal(typeof r[10],'number',r[2]))});
ok('статус словами не расходится с состоянием',()=>{D.eq.forEach(r=>{if(/завершены/.test(r[5])&&!/не завершены/.test(r[5]))assert.equal(M.stEq(r),'done',r[1]);if(/не начаты/.test(r[5]))assert.equal(M.stEq(r),'none',r[1])});
  D.pipe.forEach(r=>assert.equal(M.stPipe(r)==='done',/^(Смонтировано|Испытано|Сдано)/.test(r[6]),r[2]));D.cab.forEach(r=>{if(/^(Проложен|Разделан|Испытан)/.test(r[8]))assert.equal(M.stCab(r),'done',r[2])})});
ok('позиции с буквами: A/B, AB, A-H, A~D',()=>{assert.deepEqual(M.split('PP-11101A/B'),{b:'PP-11101',l:'AB'});assert.equal(M.split('CV-12101 A/B').l,'AB');assert.equal(M.split('EW-12301A-H').l,'ABCDEFGH');assert.equal(M.split('SM-12303A~D').l,'ABCD');
  assert.deepEqual(M.split('PP-114.101A/B'),{b:'PP-114.101',l:'AB'});assert(M.eq('PP-11101A'));assert.equal(M.eq('XX-99999'),null)});
global.window={};require('./cables.js');require('./pipes-net.js');const C=window.CABLE_DATA;
const share=(a,f)=>a.filter(f).length/a.length;
ok('кабели модели находятся в отчёте: КИП все, электрика не меньше 95 %',()=>{assert.equal(share(C.kipCab,c=>M.cab(c[2],true)),1);assert(share(C.lvCab.concat(C.hvCab),c=>M.cab(c[2],false))>.95)});
ok('линии отчёта находятся в модели: не меньше 85 %',()=>{const src=fs.readFileSync(path.join(__dirname,'model.html'),'utf8')+fs.readFileSync(path.join(__dirname,'pipes-net.js'),'utf8'),codes=new Set(M.pipeCodes(src));
  const s=share(D.pipe,r=>M.pipeCodes(r[2]).some(c=>codes.has(c)));assert(s>.85,String(s))});
console.log(`montage.selftest: ${n} проверок, на ${D.date}`);
