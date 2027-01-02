import {splitWeights} from './management-split.mjs';
import weights from './page-weights.mjs';

// Use cumulative compressed bytes, sharing pages between sibling headings.
// Descendants subdivide the parent's range, never a second copy of the page.
export function outlineBytes(pdf,rows,bytes){
  const sizes=weights[pdf.fingerprints?.[0]]||splitWeights(pdf,weights);
  const totals=[0];
  if(sizes?.length===pdf.numPages)for(const n of sizes)totals.push(totals.at(-1)+n);
  const total=bytes||totals.at(-1);
  if(!total)return;
  const offset=p=>Math.round(total*(totals.length>1?totals[p-1]/totals.at(-1):(p-1)/pdf.numPages));
  function assign(children,low,high){
    const groups=new Map();
    for(const row of children){
      const page=row.page;
      if(!Number.isInteger(page)||page<1||page>pdf.numPages)continue;
      const start=Math.min(high-1,Math.max(low,offset(page)));
      if(!groups.has(start))groups.set(start,[]);
      groups.get(start).push(row);
    }
    const starts=[...groups.keys()].sort((a,b)=>a-b);
    const cuts=starts.map((start,i)=>{
      const next=groups.get(start)[0],prev=groups.get(starts[i-1])?.at(-1);
      if(!prev||prev.children.at(-1)?.page!==next.page)return start;
      return Math.floor((start+Math.min(high,offset(next.page+1)))/2);
    });
    for(const [index,key] of starts.entries()){
      const list=groups.get(key),start=cuts[index],end=cuts[index+1]??high;
      const shared=Math.max(1,Math.min(end,offset(list[0].page+1))-start);
      for(const [i,r] of list.entries()){
        const from=start+Math.floor(i*shared/list.length);
        const to=i===list.length-1?end:start+Math.floor((i+1)*shared/list.length);
        if(to<=from)continue;
        r.bytes=to-from;
        if(r.children.length)assign(r.children,from,to);
      }
    }
  }
  for(let i=rows.length-1;i>=0;i--)rows[i].page??=rows[i].children.find(c=>c.page)?.page;
  assign(rows.filter(r=>!r.parent),0,total);
  return totals.length>1?'페이지별 압축 용량 기준':'페이지 수 기준';
}
