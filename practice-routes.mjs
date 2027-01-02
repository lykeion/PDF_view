import {splitGuide} from './management-split.mjs';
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
