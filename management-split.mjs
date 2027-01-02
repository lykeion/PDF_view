// Generated inventory is limited to PDF identifiers and numerical ranges.
// The files are optional and their folders, annotations and titles stay local.
import management from './management-links.mjs';

const rows=[
  // inventory:start
  ["d45916956c219434ddceab23ecb07008",26777656,1,8],
  ["fcfb23a733ff2b349b5acee0ca972b65",54397399,9,42],
  ["343e93d4b95089d06dea0744562a3bdf",26860172,43,74],
  ["5456d49db2311af2a283ae63d68665d0",32708271,75,114],
  ["8e082ddea0f9a6752ac9c546fde25ea0",17264706,115,136],
  ["7ff1be0af0fa406dd6dc8adb30781bc5",40700875,137,186],
  ["118040195c2654030a6b3f4121c84528",19799629,187,210],
  ["b9b8d5acb0c550b44c77b1ad0ceb27e1",8554205,211,220],
  ["6020d72e6d27fb3bc6de53359a6574f1",6720761,221,230],
  ["1585c1996c3b292a4c822313a451b86b",6507842,231,240],
  ["afc0600f6a128aedd02aba9fb294ab10",15060533,241,260],
  ["88c9ce134e9aa9dda00d5ca54523b201",9151757,261,272],
  ["97c94fc73bc7e41252850d5649e98690",10715550,273,286],
  ["ad32370527721285ed24a25d1533ae2a",11129847,287,300],
  ["ef2ca1f73077272d5833e9d38413f8e4",13260992,301,318],
  ["7f033f70835c2cf70d4766af8ed30a4e",22456812,319,348],
  ["e4b32880aade2e0e8f458dd07b352833",12520045,349,364],
  ["373ac47e4a0f453b3824d055ead143ff",19376095,365,390],
  ["cea6584bce6783fcf10e1c30de9bc83b",7535219,391,400],
  ["26685e9e6904ce2989827b07ad038b75",9990745,401,412],
  ["bbde5d6211cca9a43d78457d0810b6f3",12162666,413,428],
  ["06338338ab29e9908fb8dd6191020fa6",7760953,429,438],
  ["f85c483495e5c5fc8a706298983c56cd",8411785,439,448],
  ["0ffa0edf6e152e3d0887c656375dcc3c",30983231,449,482],
  // inventory:end
].map(([fingerprint,bytes,first,last],index)=>{
  const chapter=management.chapters[index-1];
  return {fingerprint,bytes,first,last,pages:last-first+1,index,
    part:chapter?.part??0, number:chapter?.number??0};
});

const fingerprints=new Map(rows.map(r=>[r.fingerprint,r]));
const lengths=new Map(rows.map(r=>[r.bytes,r]));

// Size is a cheap shelf hint. Study routes require the opened PDF's identifier.
export function splitFile(file){return lengths.get(file?.size)??null;}
export function splitInfo(pdf){
  const row=fingerprints.get(pdf?.fingerprints?.[0]);
  return row?.pages===pdf?.numPages?row??null:null;
}
export function splitWeights(pdf,weights){
  const row=splitInfo(pdf);
  return row?weights?.[management.fingerprint]?.slice(row.first-1,row.last)??null:null;
}

// Never follow a link to a filesystem path. Extract only the chapter and a
// validated PDF destination for the caller to open via the viewer's own catalog.
export function splitTarget(pdf,annotation){
  if(splitInfo(pdf)?.index!==0||annotation?.subtype!=='Link')return null;
  const ref=annotation.unsafeUrl;
  if(typeof ref!=='string'||ref.length>512)return null;
  const match=/^\.\.\/([123])\.[^/\\:#]+\/(\d\d)_[^/\\:#]+\.pdf#(\[.*\])$/u.exec(ref);
  if(!match)return null;
  const row=rows.find(x=>x.part===Number(match[1])&&x.number===Number(match[2]));
  if(!row)return null;
  let dest;
  try{dest=JSON.parse(match[3]);}catch{return null;}
  if(!Array.isArray(dest)||dest.length!==5||!Number.isInteger(dest[0])||
     dest[0]<0||dest[0]>=row.pages||dest[1]?.name!=='XYZ'||dest[2]!==0||
     !Number.isFinite(dest[3])||dest[3]<0||dest[3]>100000||dest[4]!==null)return null;
  return {...row,dest:[dest[0],{name:'XYZ'},0,dest[3],null]};
}

const heading=item=>item?.title?.replace(/ · \d+쪽$/,'');
function attach(items,link){
  for(const item of items||[]){
    item.link=link;
    if(item.items?.length)attach(item.items,link);
  }
}

export function splitGuide(pdf,native=[]){
  const row=splitInfo(pdf);
  if(!row)return null;
  if(row.index===0){
    // Ranges on the eight printed contents pages, in chapter order.
    const sections=[2,2,2,4,4,4,4,1],links=[];
    let cursor=0;
    for(const [i,count] of sections.entries()){
      for(let j=0;j<count;j++){
        const chapter=management.chapters[cursor++];
        links.push({...chapter,kind:'chapter',label:chapter.part+'편 '+chapter.number+'장',
          pageStart:i+1,pageEnd:i+1});
      }
    }
    return {outline:native,links,label:'경영학개론 목차',whole:null};
  }
  const chapter=management.chapters[row.index-1];
  const lead=chapter.number===1?native.find(item=>/^제\d+편/.test(item.title)):null;
  const headingRow=native.find(item=>/^\d+장/.test(item.title));
  const label=heading(headingRow)||row.part+'편 '+row.number+'장';
  const direct={...chapter,kind:'chapter',label,
    pageStart:chapter.pageStart-row.first+1,pageEnd:row.pages};
  const links=[direct];
  attach(native,direct);
  if(headingRow)headingRow.practice=direct;
  if(lead){
    const part=management.parts.find(x=>x.part===row.part);
    const scope={...part,kind:'part',label:heading(lead),pageStart:1,pageEnd:row.pages};
    lead.practice=lead.link=scope;
    links.unshift(scope);
  }
  return {outline:native,links,label,whole:{...direct,label:'이 장 전체 문제'}};
}
