// Отчёт о монтаже: общие правила вкладки «Монтаж» (montage.html) и кнопки «Монтаж» 3D-модели (docs/montazh.md).
// Данные — montage-data.js. Состояния: done — смонтировано, test — стоит, нужны испытания, part — в работе, none — не начато.
(function(){
'use strict';
const D=typeof require==='function'&&typeof module!=='undefined'?require('./montage-data.js'):self.MONTAGE_DATA;
const RANK=['none','part','test','done'];
const STATE={done:{n:['смонтировано','montaj qilingan'],c:'#2E9E5B'},test:{n:['стоит, нужны испытания','o‘rnatilgan, sinov kerak'],c:'#8CC63F'},
  part:{n:['в работе','ishlanmoqda'],c:'#F2B705'},none:{n:['не начато','boshlanmagan'],c:'#8A949B'}};
// Строка отчёта → состояние. Проценты в файле считают и испытания: смонтированная линия — 60 %, проложенный кабель — 50 %
function stEq(r){const p=r[4]||0;return p>=100?'done':p>=80&&/испытани/i.test(r[5]||'')?'test':p>0?'part':'none'}
function stPipe(r){const p=r[8]||0;return p>=60?'done':p>0?'part':'none'}
function stCab(r){const p=r[10]||0;return p>=50?'done':p>0?'part':'none'}
// Строка сводки, в которую входит отделение: 114 файл считает вместе с 112, эстакаду 116 — с общезаводской частью
const HOME={'114':'112','116':'100','133':'133/134','134':'133/134'};
const home=d=>HOME[d]||d;
const norm=s=>String(s||'').replace(/[\s()]/g,'').toUpperCase();
// «PP-11101A/B», «PP-10103AB», «EW-12301A-H», «SM-12303A~D» → основа и буквы
function split(tag){const m=norm(tag).match(/^([A-Z]+-?\d[\d.]*)(.*)$/);if(!m)return{b:norm(tag),l:''};
  let l=m[2];const g=l.match(/^([A-Z])[-~…]+([A-Z])$/);if(g){l='';for(let c=g[1].charCodeAt(0);c<=g[2].charCodeAt(0);c++)l+=String.fromCharCode(c)}
  return{b:m[1],l:l.replace(/[^A-Z]/g,'')}}
const pipeCodes=s=>String(s||'').match(/[A-Z]{1,4}-\d{5,6}/g)||[];
const push=(m,k,v)=>{const a=m.get(k);if(a)a.push(v);else m.set(k,[v])};
const EQ=new Map(),PIPE=new Map(),CAB=new Map();
D.eq.forEach(r=>push(EQ,split(r[1]).b,r));
D.pipe.forEach(r=>pipeCodes(r[2]).forEach(c=>push(PIPE,c,r)));
// У электрики силовой и контрольные кабели одного двигателя идут под одним номером: контрольный к местному посту в модели — «…-C1»,
// к шкафам ввода-вывода DCS в модели не показан, поэтому в сверку не берётся
D.cab.forEach(r=>push(CAB,r[1]+norm(r[2])+(r[1]==='e'&&/Местный щит управления/i.test(r[4])?'-C1':r[1]==='e'&&/ввода-вывода/i.test(r[4])?'-IO':''),r));
// Несколько строк на один предмет: одинаковые — их состояние; разные — «в работе», но «стоит» и «смонтировано» вместе — «стоит, нужны испытания»
function merge(rows,f){if(!rows||!rows.length)return null;const s=[...new Set(rows.map(f))].sort((a,b)=>RANK.indexOf(a)-RANK.indexOf(b));
  return{st:s.length===1?s[0]:s[0]==='test'?'test':'part',rows}}
function eq(tag){const t=split(tag),a=EQ.get(t.b);if(!a)return null;
  const own=t.l?a.filter(r=>{const l=split(r[1]).l;return !l||[...t.l].some(c=>l.includes(c))}):a;return merge(own,stEq)}
const pipe=code=>merge([...new Set(pipeCodes(code).flatMap(c=>PIPE.get(c)||[]))],stPipe);
const cab=(no,kip)=>merge(CAB.get((kip?'k':'e')+norm(no)),stCab);
const M={D,STATE,RANK,stEq,stPipe,stCab,home,split,norm,pipeCodes,eq,pipe,cab};
if(typeof module!=='undefined'&&module.exports)module.exports=M;else self.MONTAGE=M;
})();
