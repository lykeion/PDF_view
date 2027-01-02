// Only known, image-only editions use this path. Unrecognized PDFs always use
// PDF.js, as do unverified bytes, rotated pages and enlarged source rasters.
export async function scanReader(pdf,size,url,file){
  if(!size||!globalThis.crypto?.subtle||!globalThis.createImageBitmap)return null;
  const item=(await import('./scan-index.mjs')).default[pdf.fingerprints[0]];
  if(!item||item.size!==size||item.pages.length!==pdf.numPages)return null;
  const controller=new AbortController();
  const entries=new Map();
  async function load(number){
    const [start,length,width,height,sha]=item.pages[number-1];
    let blob;
    if(file)blob=file.slice(start,start+length,'image/jpeg');
    else{
      const response=await fetch(url,{headers:{Range:'bytes='+start+'-'+(start+length-1)},signal:controller.signal,cache:'no-store'});
      if(response.status!==206||Number(response.headers.get('content-length'))!==length){
        await response.body?.cancel();return null;
      }
      blob=new Blob([await response.blob()],{type:'image/jpeg'});
    }
    const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
    if(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')!==sha)return null;
    return {width,height,blob};
  }
  function image(number){
    if(!entries.has(number)){
      if(entries.size>=4)entries.delete(entries.keys().next().value);
      entries.set(number,load(number).catch(()=>null));
    }
    return entries.get(number);
  }
  return {
    supports(page){
      const spec=item.pages[page.pageNumber-1];
      return !!spec && !page.rotate && page.userUnit===1 && page.view[2]===spec[2] && page.view[3]===spec[3];
    },
    warm(numbers){for(const n of numbers)if(item.pages[n-1])void image(n);},
    async paint(canvas,n){
      const src=await image(n);
      if(!src||canvas.width!==src.width||canvas.height!==src.height)return false;
      let bitmap;
      try{
        bitmap=await createImageBitmap(src.blob,{imageOrientation:'none',colorSpaceConversion:'none'});
        if(controller.signal.aborted||bitmap.width!==canvas.width||bitmap.height!==canvas.height)return false;
        canvas.getContext('2d',{alpha:false,willReadFrequently:true}).drawImage(bitmap,0,0);
        canvas.dataset.scan='true';
        return true;
      }catch{return false;}finally{bitmap?.close();}
    },
    trim(){entries.clear();},
    dispose(){controller.abort();entries.clear();}
  };
}
