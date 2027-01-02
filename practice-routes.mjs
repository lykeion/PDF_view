import {splitGuide,splitFile} from './management-split.mjs';
import management from './management-links.mjs';
import {retailOutline,retailSource} from './retail-outline.mjs';
import weights from './page-weights.mjs';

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
  for(const {parts,node,parentPractice} of records){
    if(!parts.length){items.push(node);continue;}
    const [name,...rest]=parts;
    if(!groups.has(name)){
      const branch=group(name,[]);
      groups.set(name,{branch,records:[]});
      items.push(branch);
    }
    const slot=groups.get(name);
    if(parentPractice&&!rest.length)slot.branch.practice=parentPractice;
    slot.records.push({parts:rest,node,parentPractice});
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

// A collection's tree is determined by its files, not the currently rendered PDF.
// File ranges and Railnote routes can be selected before opening that file.
function leaf(file,title=nameOf(file),props={}){
  const pageCount=splitFile(file)?.pages??retailBySize.get(file.size)?.sizes.length;
  return {file,title,tag:'',bytes:file.size,pageCount,items:[],...props};
}
const linkTo=(url,label)=>({url,label});
const rangeBytes=(sizes,from,to)=>sizes.slice(from-1,to).reduce((sum,n)=>sum+n,0);
function pageRange(sizes,page,end=sizes.length){
  return {page,pageCount:end-page+1,bytes:rangeBytes(sizes,page,end)};
}
const retailBySize=new Map();
for(const [fingerprint,sizes] of Object.entries(weights)){
  const record=retailSource(fingerprint);
  if(record)retailBySize.set(rangeBytes(sizes,1,sizes.length),{record,sizes});
}
export function isRetailFile(file){return retailBySize.has(file.size);}

function retailRecord(file,catalog){
  const metadata=retailBySize.get(file.size);
  const node=leaf(file);
  if(!metadata)return {node,parts:pathOf('retail',file)};
  const {record,sizes}=metadata;
  const {sourceId,group:folder,relativePath,subject,part}=record;
  const parts=pathOf('retail',{group:folder,relativePath});
  if(/^exam-\d{4}-[1-3]$|^frequent-s0[1-4]$/.test(sourceId)){
    node.practice=linkTo(retail+'retailSource='+sourceId,node.title);
  }
  if(!subject||!part)return {parts,node};
  const entry=catalog.find(item=>item.group===folder&&item.relativePath===relativePath);
  const scope=subject+'-'+part;
  const title=part+'편 '+(entry?.label||node.title.replace(/^\d+\s*/,''));
  const practice=linkTo(retail+'retailPart='+scope,subject+'과목 '+title);
  if(!entry?.links?.length)return {parts,node:{...node,practice}};
  const items=entry.links.map(link=>{
    const label=link.kind==='textbook'?'교재 말미 문제':link.label;
    return leaf(file,label,{tag:link.kind+'-'+link.pageStart,
      ...pageRange(sizes,link.pageStart,link.pageEnd),sizeBasis:'페이지별 압축 용량 기준',
      practice:linkTo(link.url,subject+'과목 '+part+'편 '+label)});
  });
  return {parts,node:group(title,items,{practice,bytes:file.size,sourceName:file.name}),
    parentPractice:linkTo(retail+'retailSubject='+subject,parts.at(-1))};
}
function businessRecord(file){
  const split=splitFile(file);
  const parts=pathOf('business',file);
  if(split?.subject!=='business'||!split.part)return {parts,node:leaf(file)};
  const chapter=management.chapters[split.index-1];
  const part=management.parts.find(p=>p.part===split.part);
  const title=chapter.number+'장 '+nameOf(file).replace(/^\d+\s*/,'');
  return {parts,node:leaf(file,title,{practice:linkTo(chapter.url,split.part+'편 '+title)}),
    parentPractice:linkTo(part.url,parts[0])};
}

export function collectionOutline(subject,files,catalog=[]){
  if(subject==='business')return folders(files.map(businessRecord));
  if(subject==='retail')return folders(files.map(file=>retailRecord(file,catalog)));
  if(subject!=='ncs')return folders(files.map(file=>({parts:pathOf(subject,file),node:leaf(file)})));
  const known=new Map(),extra=[];
  for(const file of files){
    const id=number(file);
    if(id===null||known.has(id))extra.push(file);else known.set(id,file);
  }
  const communication=known.get(1),math=known.get(2),problem=known.get(3),answers=known.get(11);
  // These are user-defined study shortcuts, not item classifications.
  const psat=[],module=[],rest=[];
  if(communication){
    psat.push(leaf(communication,'의사소통능력',{tag:'psat'}));
    module.push(leaf(communication,'의사소통능력',{tag:'module'}));
  }
  if(math){
    const {sizes}=splitFile(math);
    psat.push(leaf(math,'수리능력 · 자료해석',{tag:'data',...pageRange(sizes,35,78),hint:'기초통계·도표분석·도표작성'}),
      leaf(math,'수리능력 · 응용수리',{tag:'applied',...pageRange(sizes,9,34),hint:'기초연산'}));
    module.push(leaf(math,'수리능력',{tag:'module'}));
  }
  if(problem){
    psat.push(leaf(problem,'문제해결능력',{tag:'psat'}));
    module.push(leaf(problem,'문제해결능력',{tag:'module'}));
  }
  const roots=[];
  const hint='같은 교재의 학습 범위 바로가기';
  if(psat.length)roots.push(group('피셋형',psat,{hint}));
  if(module.length)roots.push(group('모듈형',module,{hint}));
  if(known.has(0))rest.push(leaf(known.get(0)));
  for(let n=4;n<=10;n++)if(known.has(n))rest.push(leaf(known.get(n)));
  if(answers){
    const {sizes}=splitFile(answers);
    roots.push(leaf(answers,'정답과 해설 · 코레일',{tag:'answers',...pageRange(sizes,2,25)}));
    rest.push(leaf(answers,'기타 정답과 해설',{tag:'extra',...pageRange(sizes,26)}));
  }
  rest.push(...folders(extra.map(file=>({parts:pathOf(subject,file),node:leaf(file)}))));
  if(rest.length)roots.push(group('나머지 목차',rest,{extra:true}));
  return roots;
}