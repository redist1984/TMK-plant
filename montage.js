// Отчёт о монтаже: общие правила вкладки «Монтаж» (montage.html) и кнопки «Монтаж» 3D-модели (docs/montazh.md).
// Данные — montage-data.js (на дату сборки) или свежие из таблицы: в браузере страница читает её сама (раздел «Обновление» ниже).
// Состояния: done — смонтировано, test — стоит, нужны испытания, part — в работе, none — не начато.
(function(){
'use strict';
const NODE=typeof require==='function'&&typeof module!=='undefined';
let D=NODE?require('./montage-data.js'):self.MONTAGE_DATA;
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
function index(){EQ.clear();PIPE.clear();CAB.clear();
D.eq.forEach(r=>push(EQ,split(r[1]).b,r));
D.pipe.forEach(r=>pipeCodes(r[2]).forEach(c=>push(PIPE,c,r)));
// У электрики силовой и контрольные кабели одного двигателя идут под одним номером: контрольный к местному посту в модели — «…-C1»,
// к шкафам ввода-вывода DCS в модели не показан, поэтому в сверку не берётся
D.cab.forEach(r=>push(CAB,r[1]+norm(r[2])+(r[1]==='e'&&/Местный щит управления/i.test(r[4])?'-C1':r[1]==='e'&&/ввода-вывода/i.test(r[4])?'-IO':''),r))}
// Несколько строк на один предмет: одинаковые — их состояние; разные — «в работе», но «стоит» и «смонтировано» вместе — «стоит, нужны испытания»
function merge(rows,f){if(!rows||!rows.length)return null;const s=[...new Set(rows.map(f))].sort((a,b)=>RANK.indexOf(a)-RANK.indexOf(b));
  return{st:s.length===1?s[0]:s[0]==='test'?'test':'part',rows}}
// Составная позиция модели «SM-13211/13212» → каждая отдельно; слово в скобках «SM-13213 (флокулянт)» — отбор по названию
const parts=tag=>{const m=norm(String(tag).replace(/\(.*\)/,'')).match(/^([A-Z]+-)(\d{5}(?:\/\d{5})+)$/);return m?m[2].split('/').map(n=>m[1]+n):[tag]};
// В таблице номер SM-13213 стоит у двух аппаратов: у теплообменника и у установки флокулянта
const TWICE={'SM-13213':/теплообменник/i};
const own=(tag,name)=>{const w=String(tag).match(/\(([а-яё]+)\)/i),re=w?new RegExp(w[1],'i'):TWICE[split(tag).b];return !re||re.test(name)};
const letters=(a,b)=>!a||!b||[...a].some(c=>b.includes(c));
// Аппарат модели tag — это строка отчёта (позиция no, название name)
const same=(tag,no,name)=>{const r=split(no);return parts(tag).some(x=>{const t=split(x.replace(/\(.*\)/,''));return t.b===r.b&&letters(t.l,r.l)})&&own(tag,name)};
function eq(tag){return merge(parts(tag).flatMap(x=>EQ.get(split(x.replace(/\(.*\)/,'')).b)||[]).filter(r=>same(tag,r[1],r[2])),stEq)}
const pipe=code=>merge([...new Set(pipeCodes(code).flatMap(c=>PIPE.get(c)||[]))],stPipe);
const cab=(no,kip)=>merge(CAB.get((kip?'k':'e')+norm(no)),stCab);
// ---- Обновление из таблицы: при открытии и раз в 10 минут, пока страница видна. Свежие данные лежат в localStorage, общем для
// вкладок «Монтаж» и «3D-модель»: читает таблицу одна страница, вторая узнаёт о них по событию storage ----
const KEY='tmk.montage.data',KSRC='tmk.montage.src',KCHK='tmk.montage.chk',EVERY=10*60e3;
const ls={get(k){try{return localStorage.getItem(k)}catch(e){return null}},set(k,v){try{localStorage.setItem(k,v);return true}catch(e){return false}},del(k){try{localStorage.removeItem(k)}catch(e){}}};
let BUILT=D;const subs=[];
const live={
  state:'',err:'',at:0,                                              // state: '' | busy | ok | err; at — когда таблица прочитана
  can:!NODE&&/^https?:$/.test(location.protocol)&&!!self.MONTAGE_PARSE,  // офлайн-файл и APK в сеть не ходят
  own:()=>ls.get(KSRC)||'',builtin:()=>!!(self.MONTAGE_SOURCE&&self.MONTAGE_SOURCE.id),
  id:()=>live.own()||(self.MONTAGE_SOURCE&&self.MONTAGE_SOURCE.id)||'',
  on:f=>subs.push(f),
  setSource(link){const id=self.MONTAGE_PARSE.idOf(link);if(!id)return false;ls.set(KSRC,id);live.refresh();return true},
  clearSource(){ls.del(KSRC);ls.del(KEY);ls.del(KCHK);live.state='';live.at=0;use(BUILT)},
  async refresh(){const id=live.id();if(!live.can||!id||live.state==='busy')return;live.state='busy';live.err='';ls.set(KCHK,String(Date.now()));tell(false);
    try{const get=async u=>{const r=await fetch(u,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});if(!r.ok)throw new Error('HTTP '+r.status);return r.text()};
      const N=await self.MONTAGE_PARSE.read(id,get,stamp(new Date()),true);if(live.id()!==id){live.state='';return}
      live.at=N.ts=Date.now();live.state='ok';ls.set(KEY,JSON.stringify({id,D:N}));use(N)}
    catch(e){live.state='err';live.err=/^(в таблице|таблица)/.test(e.message)?e.message:'';tell(false)}}};
// ссылки на этом устройстве нет: сайт сам обновляет montage-data.js раз в час (pages.yml в tmk-plant), берём оттуда
async function rebuilt(){ls.set(KCHK,String(Date.now()));try{const r=await fetch('montage-data.js',{cache:'no-cache'});if(!r.ok)return;const m={exports:{}};new Function('module',await r.text())(m);
  if(m.exports&&(m.exports.ts||0)>(BUILT.ts||0)&&!self.MONTAGE_PARSE.check(m.exports).length){BUILT=m.exports;if(!live.id())use(BUILT)}}catch(e){}}
const two=n=>String(n).padStart(2,'0'),stamp=d=>`${two(d.getDate())}.${two(d.getMonth()+1)}.${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
const tell=changed=>subs.forEach(f=>f(changed));
const body=x=>JSON.stringify([x.dep,x.all,x.eq,x.pipe,x.cab,x.work]);
function use(N){const ch=body(N)!==body(D);D=N;if(ch)index();tell(ch)}
function stored(){try{const s=JSON.parse(ls.get(KEY)||'null');return s&&s.id===live.id()&&s.D.ts>(BUILT.ts||0)&&!self.MONTAGE_PARSE.check(s.D).length?s.D:null}catch(e){return null}}
if(live.can){const s=stored();if(s){D=s;live.at=s.ts;live.state='ok'}}
index();
if(live.can){const due=()=>{if(document.visibilityState==='visible'&&Date.now()-(+ls.get(KCHK)||0)>=EVERY)live.id()?live.refresh():rebuilt()};
  addEventListener('storage',e=>{if(e.key===KEY||e.key===KSRC){const s=stored();if(s){live.at=s.ts;live.state='ok';use(s)}else if(!live.own()&&e.key===KEY){live.state='';live.at=0;use(BUILT)}}});
  document.addEventListener('visibilitychange',due);setInterval(due,60e3);setTimeout(due,1500)}
const M={get D(){return D},live,STATE,RANK,stEq,stPipe,stCab,home,split,norm,pipeCodes,same,eq,pipe,cab};
if(typeof module!=='undefined'&&module.exports)module.exports=M;else self.MONTAGE=M;
})();
