// Чтение Google-таблицы «Статус монтажа и график»: листы → данные отчёта. Один разбор для сборки montage-data.js
// (tools/build-montage.js) и для обновления в браузере (montage.js). Листы с численностью людей, прогнозом и графиками не читаются.
(function(){
'use strict';
const URL_='https://docs.google.com/spreadsheets/d/';
const SHEETS=['ОБЩИЙ ПРОГРЕСС','Оборудование','Сверка трубопроводов','Сверка кабелей электрика','Сводка кабелей по КИПиА','Трубопроводы','Электрика','КИПиА','Футеровка','ВКиПТ','ОВК','АКЗ'];
const WORKS=[['Трубопроводы',1],['Электрика',2],['КИПиА',3],['Футеровка',4],['ВКиПТ',5],['ОВК',6],['АКЗ',7]];
const ENT={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
const decode=s=>s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(m,e)=>e[0]==='#'?String.fromCodePoint(/^#x/i.test(e)?parseInt(e.slice(2),16):+e.slice(1)):e.toLowerCase() in ENT?ENT[e.toLowerCase()]:m);
// Строки листа с учётом объединённых ячеек; пустые строки отброшены
function table(html){const rows=[],span=new Set(),re=/<(tr|td)\b([^>]*)>|<\/td>/gi,n=(a,k)=>+((a.match(new RegExp(k+'="?(\\d+)','i'))||[])[1]||1);let m,cell=null;
  while((m=re.exec(html))){if(m[1]&&m[1].toLowerCase()==='tr')rows.push([]);else if(m[1])cell={at:re.lastIndex,cs:n(m[2],'colspan'),rs:n(m[2],'rowspan')};
    else if(cell&&rows.length){const r=rows.length-1,row=rows[r];while(span.has(r+','+row.length))row.push('');
      for(let i=0;i<cell.cs;i++)for(let j=1;j<cell.rs;j++)span.add((r+j)+','+(row.length+i));
      row.push(decode(html.slice(cell.at,m.index).replace(/<br\b[^>]*>/gi,' ').replace(/<[^>]*>/g,'')).replace(/\s+/g,' ').trim());for(let i=1;i<cell.cs;i++)row.push('');cell=null}}
  return rows.filter(r=>r.some(Boolean)).map(r=>{while(r.length<18)r.push('');return r})}
const num=s=>{const m=/^-?[\d\s]+(?:,\d+)?/.exec(s||'');return m&&/\d/.test(m[0])?parseFloat(m[0].replace(/\s/g,'').replace(',','.')):null};
const pct=s=>/%/.test(s||'')?num(s):null;
// Номер отделения из заголовка группы («Отделение 111 — …», «114.1 Станция…», «… (112) — КИПиА»)
const DEP=[[/пожарн[а-яё]* (насосн[а-яё]* )?станци/,'101'],[/112 и 114/,'112'],[/115 и 137/,'115'],[/123\/124/,'123/124'],[/133\/134/,'133/134'],[/эстакад/,'116'],[/общезаводск/,'100']];
function depOf(title){const t=title.toLowerCase(),d=DEP.find(x=>x[0].test(t));if(d)return d[1];const m=title.match(/(?<![\d.])(1[0-4]\d(?:\.1)?)(?![\d.]*\d)/);return m?m[1]:null}
// Статусы файла без опечаток
const STATUS={'Монтажные работы заверешены':'Монтажные работы завершены','Монтажные работы не заверешны':'Монтажные работы не завершены','Необходимо произвести испытания':'Необходимо провести испытания'};
function build(sheet,date,notes){
  const total=sheet['ОБЩИЙ ПРОГРЕСС'],dep=total.slice(1).map(r=>({k:r[0],p:r.slice(1,9).map(pct),t:pct(r[9])})),all=dep.pop(),eq=[],pipe=[],cab=[],work=[];let d=null,grp='';
  sheet['Оборудование'].slice(2).forEach(r=>{if(!r[4]){d=depOf(r[1])||d;return}const q=[d,r[1],r[2],r[3],pct(r[4]),STATUS[r[6]]||r[6]];if(notes&&r[7])q.push(r[7]);eq.push(q)});
  d=null;sheet['Сверка трубопроводов'].slice(2).forEach(r=>{if(!r[2])d=depOf(r[1]);else if(r[2].startsWith('линий'))grp=r[1];else pipe.push([d,grp,r[2],r[3],num(r[4]),num(r[6]),r[11],r[12],pct(r[13])])});
  [['Сверка кабелей электрика','e'],['Сводка кабелей по КИПиА','k']].forEach(([name,net])=>{const rows=sheet[name];d=null;let at=0;rows.forEach((r,i)=>{if(r[4]==='№ кабеля')at=i+1});
    rows.slice(at).forEach(r=>{if(r[1]&&!r[4]){const x=depOf(r[1]);if(/^(Отделени|Общезаводск|Кабели)/.test(r[1])&&x)d=x;
        const own=r[1].match(/\(отд\. ([\d./]+)\)/);if(own)d=own[1]}                  // кабели, проложенные по факту: отделение — в заголовке подгруппы
      else if(r[4])cab.push([d,net,r[4],r[6],r[7],r[8],r[9],num(r[10]),r[13],r[14],pct(r[15])].concat(net==='k'?[r[3]]:[]))})});
  WORKS.forEach(([name,i])=>{d=null;sheet[name].forEach(r=>{if(r[1]&&!r[2]&&r[6].includes('%'))d=depOf(r[1]);else if(d&&/^\d+$/.test(r[1])&&r[2])work.push([d,i,r[2],r[4],num(r[5]),pct(r[6])])})});
  return{date,disc:total[0].slice(1,9),dep,all,eq,pipe,cab,work}}
// Что не так с прочитанным (строки таблицы передвинули, лист пуст): такие данные не показываем
function check(D){const e=[],ks=new Set(D.dep.map(x=>x.k)),HOME={'114':'112','116':'100','133':'133/134','134':'133/134'};
  if(D.dep.length<10||D.disc.length!==8||!D.all||D.all.t===null)e.push('сводка');
  [['eq','оборудование',4],['pipe','трубопроводы',8],['cab','кабели',10],['work','работы',5]].forEach(([k,n,p])=>{const a=D[k];
    if(a.length<10||a.filter(r=>r[p]===null||!ks.has(HOME[r[0]]||r[0])).length>a.length*.05)e.push(n)});return e}
// Номер таблицы из ссылки или сам номер
const idOf=s=>{const m=String(s||'').match(/\/d\/([\w-]{20,})/)||String(s||'').trim().match(/^([\w-]{20,})$/);return m?m[1]:''};
async function read(id,get,date,notes){
  const page=await get(URL_+id+'/htmlview'),gid={},re=/name: "((?:[^"\\]|\\.)*)", pageUrl: "[^"]*", gid: "(\d+)"/g;let m;while((m=re.exec(page)))gid[m[1]]=m[2];
  const no=SHEETS.filter(n=>!gid[n]);if(no.length)throw new Error('в таблице нет листов: '+no.join(', '));
  const S={};await Promise.all(SHEETS.map(async n=>{S[n]=table(await get(URL_+id+'/htmlview/sheet?headers=true&gid='+gid[n]))}));
  const D=build(S,date,notes),bad=check(D);if(bad.length)throw new Error('таблица изменилась, не читается: '+bad.join(', '));return D}
const P={read,idOf,table,depOf,num,check};
if(typeof module!=='undefined'&&module.exports)module.exports=P;else self.MONTAGE_PARSE=P;
})();
