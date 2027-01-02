'use strict';
const fs = require('node:fs/promises');
const {createReadStream, constants} = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');

const groups = new Set(['유관사 개념 pdf','유관사 기출 pdf','유관사 최빈출 pdf','경영학 개념 pdf','NCS 개념 pdf']);
const running = new Set();
const pdfHeader = Buffer.from('%PDF-');
const stalePart = /^\.sync-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.part$/;
const key = value => createHash('sha256').update(value.toLowerCase()).digest('hex');
const stamp = s => [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join('/');
const info = file => fs.lstat(file,{bigint:true}).catch(e => { if (e.code !== 'ENOENT') throw e; });
class LibraryError extends Error {}
const invalid = () => new LibraryError('교재 목록의 경로 또는 파일 정보가 올바르지 않습니다.');
const unsafe = () => new LibraryError('교재 저장 폴더에 링크나 같은 이름의 항목이 있습니다. 폴더를 확인하세요.');

function validate(manifest) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.files) || manifest.files.length > 10000) throw invalid();
  const seen = new Set();
  return manifest.files.map(item => {
    if (typeof item?.path !== 'string' || !Number.isSafeInteger(item.size) || item.size < 5 || item.size > 2**31 ||
        typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256) ||
        item.asset !== item.sha256 + '.pdf') throw invalid();
    const name = item.path.normalize('NFC'), parts = name.split('/');
    // Match the viewer's folder depth. Also reject device names, ADS and Windows path aliases.
    if (!groups.has(parts[0]) || parts.length < 2 || parts.length > 8 || !/\.pdf$/i.test(name) ||
        parts.some(p => !p || p.length > 255 || p !== p.trim() || /^[.]|[.]$|[<>:"\\|?*\x00-\x1f]/.test(p) ||
        /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(p)) ||
        seen.has(name.toLowerCase())) throw invalid();
    seen.add(name.toLowerCase());
    return {path:name, size:item.size, sha256:item.sha256, asset:item.asset};
  });
}

// Walk one component at a time, never mkdir recursively across a junction.
async function directory(root, parts, create) {
  let dir = root;
  for (const part of ['', ...parts]) {
    dir = path.join(dir,part);
    let s = await info(dir);
    if (!s && create && part) {
      await fs.mkdir(dir).catch(e => { if (e.code !== 'EEXIST') throw e; });
      s = await info(dir);
    }
    if (!s && !create) return null;
    if (!s?.isDirectory() || s.isSymbolicLink()) throw unsafe();
  }
  return dir;
}

async function loadCache(file) {
  const s = await info(file);
  if (!s) return {};
  if (!s.isFile() || s.isSymbolicLink()) throw unsafe();
  if (s.size > 8_000_000n) return {};
  const raw = await fs.readFile(file,'utf8');
  try {
    const data = JSON.parse(raw);
    if (data?.version === 1 && data.entries && typeof data.entries === 'object') return data.entries;
  } catch { /* Missing provenance means the original file must be preserved. */ }
  return {};
}

async function saveCache(file, entries) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp,JSON.stringify({version:1,entries}),{flag:'wx'});
    await fs.rename(temp,file);
  } finally { await fs.unlink(temp).catch(()=>{}); }
}

async function hashFile(file, s) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const end = await info(file);
  if (!end?.isFile() || stamp(end) !== stamp(s)) throw new LibraryError('교재가 확인 도중 변경됐습니다. 다시 확인하세요.');
  return hash.digest('hex');
}

// Find same-content imports even when the user renamed a PDF or moved it into another folder.
// Persist only opaque path keys, local file identities and digests. A user file is never adopted.
async function inventory(root, existing, files, cache, entries) {
  const sizes = new Set(files.map(f => BigInt(f.size)));
  const destinations = new Map(files.map(f => [key(path.join(root,'library',f.path)),f.sha256]));
  const present = new Set();
  async function inspect(file, local) {
    const id = key(file);
    if (entries[id]) return;
    const s = await info(file);
    if (!s?.isFile() || (!destinations.has(id) && !sizes.has(s.size) && !cache[id]?.managed)) return;
    const previous = cache[id];
    const sha256 = previous?.stamp === stamp(s) && /^[0-9a-f]{64}$/.test(previous.sha256)
      ? previous.sha256 : await hashFile(file,s);
    const managed = local && previous?.managed === true && previous.sha256 === sha256;
    entries[id] = {stamp:stamp(s),sha256,managed};
    // A managed file being replaced cannot satisfy another entry in this same release.
    if (!managed || !destinations.has(id) || destinations.get(id) === sha256) present.add(sha256);
  }
  async function walk(dir, depth) {
    for (const f of await fs.readdir(dir,{withFileTypes:true})) {
      if (f.isSymbolicLink()) continue;
      const child = path.join(dir,f.name);
      if (f.name.startsWith('.')) {
        // Only UUID v4 partials created by this downloader in its own managed folders.
        if (f.isFile() && stalePart.test(f.name)) {
          const s = await info(child);
          if (s?.isFile() && s.nlink === 1n && Date.now()-Number(s.mtimeMs) > 86_400_000)
            await fs.unlink(child).catch(()=>{});
        }
        continue;
      }
      if (f.isDirectory() && depth < 6) await walk(child,depth+1);
      if (f.isFile() && /\.pdf$/i.test(f.name)) await inspect(child,true);
    }
  }
  for (const group of groups) {
    const dir = await directory(root,['library',group],false);
    if (dir) await walk(dir,0);
  }
  for (const file of existing) {
    if (typeof file === 'string' && path.isAbsolute(file) && /\.pdf$/i.test(file)) await inspect(file,false);
  }
  return present;
}

async function receive(file, item, openAsset, report) {
  const out = await fs.open(file,'wx');
  try {
    const hash = createHash('sha256');
    let length = 0, header = Buffer.alloc(0), tail = Buffer.alloc(0);
    const rejected = () => new LibraryError('내려받은 PDF의 형식, 크기 또는 해시가 일치하지 않습니다. 다시 시도하세요.');
    for await (const value of await openAsset(item)) {
      if (!(value instanceof Uint8Array) || length + value.byteLength > item.size) throw rejected();
      const chunk = Buffer.from(value.buffer,value.byteOffset,value.byteLength);
      if (header.length < 5) header = Buffer.concat([header,chunk.subarray(0,5-header.length)]);
      if (header.length === 5 && !header.equals(pdfHeader)) throw rejected();
      tail = chunk.length >= 1024 ? chunk.subarray(-1024) : Buffer.concat([tail,chunk]).subarray(-1024);
      hash.update(chunk);
      await out.writeFile(chunk);
      length += chunk.length;
      report(chunk.length);
    }
    if (length !== item.size || hash.digest('hex') !== item.sha256 || !tail.includes('%%EOF')) throw rejected();
    await out.sync();
    return stamp(await out.stat({bigint:true}));
  } finally { await out.close(); }
}

// New paths are published without overwriting a file created while the download was in flight.
// Replacements require a fresh hash of the old, previously downloaded version.
async function commit(temp, file, previous, verified) {
  const written = await info(temp);
  if (!written?.isFile() || written.nlink !== 1n || stamp(written) !== verified) throw unsafe();
  const s = await info(file);
  if (previous) {
    if (!previous.managed || !s?.isFile() || s.nlink !== 1n || previous.stamp !== stamp(s) ||
        await hashFile(file,s) !== previous.sha256) return false;
    await fs.rename(temp,file);
  } else {
    if (s) return false;
    try { await fs.link(temp,file); }
    catch (e) {
      if (e.code === 'EEXIST') return false;
      if (!['ENOTSUP','EPERM','ENOSYS'].includes(e.code)) throw e;
      await fs.copyFile(temp,file,constants.COPYFILE_EXCL);
    }
    await fs.unlink(temp);
  }
  return true;
}

async function run({root,manifest,existing=[],openAsset,progress=()=>{}}) {
  const files = validate(manifest);
  await directory(root,[],true);
  const cacheFile = path.join(root,'.library-sync.json');
  const cache = await loadCache(cacheFile), entries = {};
  const result = {downloaded:0,skipped:0,conflicts:0,bytes:0};
  let totalBytes = null, lastProgress = 0;
  const report = (delta=0) => {
    result.bytes += delta;
    if (delta && Date.now()-lastProgress < 100) return;
    lastProgress = Date.now();
    progress({done:result.downloaded+result.skipped+result.conflicts,total:files.length,
      downloaded:result.downloaded,bytes:result.bytes,totalBytes});
  };
  report();
  const present = await inventory(root,existing,files,cache,entries);
  const queue = [];
  totalBytes = 0;
  for (const item of files) {
    const file = path.join(root,'library',item.path), id = key(file), previous = entries[id];
    if (present.has(item.sha256)) { result.skipped++; continue; }
    if (previous && !previous.managed) { result.conflicts++; continue; }
    queue.push({item,file,id,previous});
    totalBytes += item.size;
    present.add(item.sha256);
  }
  report();
  // Persist completed paths during long downloads. An app restart can resume without
  // losing provenance, and the two workers never overwrite each other's metadata.
  let pending = Promise.resolve();
  function checkpoint() {
    pending = pending.then(async () => {
      await directory(root,[],true);
      await saveCache(cacheFile,entries);
    });
    return pending;
  }
  if (JSON.stringify(cache) !== JSON.stringify(entries)) await checkpoint();
  let next = 0, failure;
  async function worker() {
    while (!failure && next < queue.length) {
      const {item,file,id,previous} = queue[next++];
      const parts = ['library',...item.path.split('/').slice(0,-1)];
      const dir = await directory(root,parts,true);
      const temp = path.join(dir,'.sync-'+randomUUID()+'.part');
      try {
        const verified = await receive(temp,item,openAsset,report);
        if (!await directory(root,parts,false)) throw unsafe();
        if (await commit(temp,file,previous,verified)) {
          entries[id] = {stamp:stamp(await info(file)),sha256:item.sha256,managed:true};
          await checkpoint();
          result.downloaded++;
        } else result.conflicts++;
        report();
      } finally {
        if (await directory(root,parts,false)) await fs.unlink(temp).catch(()=>{});
      }
    }
  }
  // Wait for both workers to settle before unlocking. Keep verified files on a partial failure.
  await Promise.all([0,1].map(() => worker().catch(e => { failure ||= e; })));
  if (failure) throw failure;
  return result;
}

async function syncLibrary(options) {
  if (!path.isAbsolute(options.root)) throw unsafe();
  const root = path.resolve(options.root), id = key(root);
  if (running.has(id)) throw new LibraryError('교재 업데이트가 이미 진행 중입니다.');
  running.add(id);
  try { return await run({...options,root}); }
  catch (error) {
    if (error instanceof LibraryError) throw error;
    if (error?.code === 'LIBRARY_AUTH') throw new LibraryError('비공개 교재 저장소에 접근할 수 없습니다. GitHub 연결과 읽기 권한을 확인하세요.');
    if (error?.code === 'ENOSPC') throw new LibraryError('교재를 저장할 디스크 공간이 부족합니다.');
    if (['EPERM','EACCES','EBUSY'].includes(error?.code)) throw new LibraryError('사용 중인 PDF를 닫고 교재 저장 폴더의 쓰기 권한을 확인하세요.');
    throw new LibraryError('교재를 내려받지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.');
  } finally { running.delete(id); }
}

module.exports = {syncLibrary,LibraryError};
