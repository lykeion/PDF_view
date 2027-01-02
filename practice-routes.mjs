import {splitGuide,splitFile} from './management-split.mjs';
import management from './management-links.mjs';
import {retailOutline} from './retail-outline.mjs';

const retail='https://railnote.web.app/?exam=distribution-2&';
const titleOf=item=>item.title.replace(/ · \d+쪽$/,'');
function flatten(items,out=[]){
  for(const item of items){out.push(item); if(item.items?.length)flatten(item.items,out);}
  return out;
}

export function documentGuide(pdf,native,catalog){
  if(pdf.fingerprints?.[0]===management.fingerprint && pdf.numPages===management.pages){
    const rows=flatten(native);
    if(rows.length!==management.entries.length)return {outline:native,links:[]};
    const links=[];
    for(const [index,entry] of management.entries.entries()){
      if(!['part','chapter'].includes(entry.kind))continue;
      const range=entry.kind==='part'?management.parts.find(p=>p.part===entry.part):management.chapters.find(c=>c.id===entry.chapter);
      const link={...range,kind:entry.kind,label:titleOf(rows[index])};
      links.push(link);
      rows[index].practice=link;
    }
    return {outline:native,links,label:'경영학개론'};
  }
  const split=splitGuide(pdf,native);if(split)return split;
  const book=retailOutline(pdf,catalog);
  if(!book)return {outline:native,links:[]};
  const {outline,links,sourceId,subject,part}=book;
  const all=[];
  let whole=null;
  if(links.length){
    whole={url:retail+'retailPart='+subject+'-'+part,label:'이 편 전체 문제',kind:'all'};
    all.push(whole,...links);
    const key=subject+'-'+part;
    if(['3-1','3-3','4-3','4-4','4-5'].includes(key)){
      all.push({kind:'integrated',url:retail+'retailIntegrated='+key,label:'이 편의 여러 장 종합 문제'});
    }
    for(const item of outline)if(item.link)item.practice=item.link;
  }else if(sourceId==='concept-s00-p03'){
    for(const item of outline){
      item.practice={kind:'subject',label:titleOf(item),url:retail+'retailSubject='+item.subject,
        pageStart:item.dest[0]+1,pageEnd:item.dest[0]+1};
      all.push(item.practice);
    }
    all.push({kind:'integrated',url:retail+'retailIntegrated=4',label:'4과목 여러 편 종합 문제'});
  }else if(/^exam-\d{4}-[1-3]$|^frequent-s0[1-4]$/.test(sourceId)){
    const exam=sourceId.startsWith('exam-');
    whole={url:retail+'retailSource='+sourceId,label:exam?'이 회차 전체 문제':'이 교재 전체 문제',kind:'all'};
    all.push(whole);
    if(!exam&&outline.length)outline[0].practice=whole;
    if(exam){
      const subjects=outline.filter(item=>item.subject);
      for(const [i,item] of subjects.entries()){
        item.practice={kind:'subject',label:titleOf(item),url:whole.url+'&retailSubject='+item.subject,
          pageStart:item.dest[0]+1,pageEnd:subjects[i+1]?.dest?.[0]??pdf.numPages};
        all.push(item.practice);
      }
    }
  }
  return {outline,links:all,whole,label:book.label};
}
export function visiblePractice(guide,pages){
  const result=new Set();
  for(const page of pages){
    const here=guide.links.filter(l=>page>=l.pageStart&&page<=l.pageEnd);
    const specific=here.filter(l=>l.kind!=='part');
    for(const link of specific.length?specific:here)result.add(link);
  }
  if(!result.size&&guide.links.length===1)result.add(guide.links[0]);
  return [...result];
}

// Collection and per-file navigation share the same guide.
export const subjects={retail:'유관사',business:'경영',ncs:'NCS',other:'내 자료'};
const nameOf=file=>file.name.replace(/\.pdf$/i,'').replace(/^(\d+)_/,'$1 ');
const sum=nodes=>nodes.reduce((s,n)=>s+n.bytes,0);
function group(title,items,props={}){
  return {title,items,folder:true,bytes:sum(items),...props};
}
function folders(records){
  const items=[],groups=new Map();
  for(const {parts,node} of records){
    if(!parts.length){items.push(node);continue;}
    const [name,...rest]=parts;
    if(!groups.has(name)){
      const branch=group(name,[]);
      groups.set(name,{branch,records:[]});
      items.push(branch);
    }
    groups.get(name).records.push({parts:rest,node});
  }
  for(const {branch,records} of groups.values()){
    branch.items=folders(records);branch.bytes=sum(branch.items);
  }
  return items;
}
function pathOf(subject,file){
  const parts=file.relativePath.split('/').slice(0,-1);
  const split=splitFile(file);
  if(subject==='business'&&split?.subject==='business'){
    return split.part?[['','1편 인사·조직·전략','2편 마케팅','3편 경영과학·운영관리'][split.part]]:[];
  }
  if(subject==='retail'){
    const path=file.group+'/'+file.relativePath;
    if(/기출/.test(path)){
      const year=path.match(/20\d\d년/);
      return year?['기출문제',year[0]]:['기출문제'];
    }
    if(/최빈출/.test(path))return ['최빈출'];
    const index=parts.findIndex(p=>/유관사 개념 pdf/.test(p));
    return ['개념',...parts.slice(index+1).map(s=>s.replace(/^(\d+)\.\s*/,'$1. '))];
  }
  return parts;
}
const number=file=>{
  const row=splitFile(file);
  return row?.subject==='ncs'?row.number:null;
};
export function startFile(subject,files){
  const first=subject==='ncs'?files.find(f=>number(f)===1):
    subject==='retail'?files.find(f=>/^\d+_목차\.pdf$/i.test(f.name)&&!/기출/.test(f.relativePath)):
    subject==='business'?files.find(f=>splitFile(f)?.index===0):null;
  return first||files[0];
}

// Branches refer to original files. Loading one PDF populates only its own
// native outline, so browsing a collection never decodes the other books.
export function collectionOutline(subject,files,current,outline){
  function leaf(file,tag='',title=nameOf(file),page=0,select=items=>items,bytes=file.size){
    const active=file.id===current.id;
    return {file,tag,title,page,bytes,active,items:active?select(outline):[]};
  }
  if(subject!=='ncs')return folders(files.map(file=>({parts:pathOf(subject,file),node:leaf(file)})));
  const known=new Map(),extra=[];
  for(const file of files){
    const id=number(file);
    if(id===null||known.has(id))extra.push(file);else known.set(id,file);
  }
  const communication=known.get(1),math=known.get(2),problem=known.get(3),answers=known.get(11);
  const psat=[],module=[],rest=[];
  if(communication){
    psat.push(leaf(communication,'psat','의사소통능력'));
    module.push(leaf(communication,'module','의사소통능력'));
  }
  if(math){
    // Verified edition: 기초연산 9–34, 기초통계 35–48, 도표분석 49–66, 도표작성 67–78.
    const sizes=splitFile(math).sizes;
    const range=(from,to)=>sizes.slice(from-1,to).reduce((a,b)=>a+b,0);
    psat.push(leaf(math,'data','수리능력 · 자료해석',35,a=>a.slice(4),range(35,78)),
      leaf(math,'applied','수리능력 · 응용수리',9,a=>a.slice(3,4),range(9,34)));
    module.push(leaf(math,'module','수리능력'));
  }
  if(problem){
    psat.push(leaf(problem,'psat','문제해결능력'));
    module.push(leaf(problem,'module','문제해결능력'));
  }
  const roots=[];
  if(psat.length)roots.push(group('피셋형',psat));
  if(module.length)roots.push(group('모듈형',module));
  let relevant=0;
  if(answers){
    relevant=splitFile(answers).sizes.slice(1,25).reduce((a,b)=>a+b,0);
    roots.push(leaf(answers,'answers','정답과 해설 · 코레일',2,a=>a.slice(1,4),relevant));
  }
  if(known.has(0))rest.push(leaf(known.get(0)));
  for(let n=4;n<=10;n++)if(known.has(n))rest.push(leaf(known.get(n)));
  if(answers){
    const hidden=answers.size-relevant;
    rest.push(leaf(answers,'extra','기타 정답과 해설',26,a=>[...a.slice(4),...a.slice(0,1)],hidden));
  }
  rest.push(...folders(extra.map(file=>({parts:pathOf(subject,file),node:leaf(file)}))));
  if(rest.length)roots.push(group('나머지 목차',rest,{extra:true}));
  return roots;
}
