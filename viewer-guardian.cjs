'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const helper = 'PDFViewerGuardian.exe';

function regularFile(file, limit) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > limit)
    throw new Error('Invalid guardian cache file');
  return fs.readFileSync(file);
}
function directory(dir) {
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid guardian cache directory');
}
function verified(slot) {
  directory(slot);
  const exe = path.join(slot, helper);
  if (regularFile(path.join(slot, 'sha256'), 64).toString('ascii') !== hash(regularFile(exe, 1024 * 1024)))
    throw new Error('Guardian cache checksum mismatch');
  return exe;
}

// The installed Windows PowerShell fallback and the compiled monitor share
// exactly one source. The update ZIP carries only scripts, never this cache.
function prepareGuardian(root) {
  root = path.resolve(root);
  const script = fs.readFileSync(path.join(root, 'viewer-lifetime.ps1'), 'utf8');
  const source = /-TypeDefinition @'\r?\n([\s\S]*?)\r?\n'@/.exec(script)?.[1];
  if (!source) throw new Error('Missing guardian source');
  const runtime = path.join(root, 'runtime');
  if (!fs.existsSync(runtime)) fs.mkdirSync(runtime);
  directory(runtime);
  const slot = path.join(runtime, 'guardian-' + hash('net4-v1\n' + source));
  if (fs.existsSync(slot)) return verified(slot);
  const dotnet = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET');
  const compiler = ['Framework64', 'Framework'].map(dir => path.join(dotnet, dir, 'v4.0.30319', 'csc.exe')).find(file => fs.existsSync(file));
  if (!compiler) throw new Error('Windows .NET compiler unavailable');
  const temp = fs.mkdtempSync(path.join(runtime, 'guardian-build-'));
  const cs = path.join(temp, 'ViewerLifetime.cs');
  const exe = path.join(temp, helper);
  const checksum = path.join(temp, 'sha256');
  try {
    fs.writeFileSync(cs, source, {flag:'wx'});
    const result = spawnSync(compiler, [
      '/noconfig','/nologo','/target:exe','/optimize+','/platform:anycpu',
      '/reference:System.dll','/reference:System.Core.dll','/reference:System.Management.dll',
      '/out:' + exe, cs
    ], {cwd:path.dirname(compiler), windowsHide:true, encoding:'utf8', timeout:5000});
    if (result.status !== 0) throw new Error('Could not compile the viewer guardian');
    fs.writeFileSync(checksum, hash(regularFile(exe, 1024 * 1024)), {flag:'wx'});
    fs.unlinkSync(cs);
    // Publish a complete pair. If another launch raced us, check its copy.
    if (!fs.existsSync(slot)) fs.renameSync(temp, slot);
    return verified(slot);
  } finally {
    for (const file of [cs, exe, checksum]) { try { fs.unlinkSync(file); } catch {} }
    try { fs.rmdirSync(temp); } catch {}
  }
}

function guardianCommand(root, profileRoot, fallback = false) {
  const track = path.resolve(profileRoot).toLowerCase() === path.resolve(root,'.browser-profile').toLowerCase();
  if (!fallback) {
    try {
      const file = prepareGuardian(root);
      const args = [String(process.pid),root,profileRoot];
      if (track) args.push('--track-launchers');
      return {file,args,compiled:true};
    } catch { /* Read-only installs and restricted compilers can use PowerShell. */ }
  }
  const file = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const args = ['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'viewer-lifetime.ps1'),'-ServerPid',String(process.pid),'-Root',root,'-ProfileRoot',profileRoot];
  if (track) args.push('-TrackLaunchers');
  return {file,args,compiled:false};
}
module.exports = {guardianCommand,prepareGuardian};
