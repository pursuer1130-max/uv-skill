'use strict';
// Resolve the actual running installation. No probes or application input.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const core = require('./uv_core.cjs');
const ini = require('./uv_printexp_scan.cjs');
const pinned = {
  PrintExp_X64: '749c98a5cebdf5308040e64a9bd75f24abe109ab768f5cdc22109a9900283b3b',
  NWReceive: 'f6b4878b51c6132d83b6d684aa7a62f396e40a083e8bb8e2e9555c9a74ebf3b4'
};
const query = String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$apps=@(Get-Process -Name PrintExp_X64,NWReceive -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{name=$_.ProcessName;id=$_.Id;session=$_.SessionId;exe=$_.Path;started=$_.StartTime.ToUniversalTime().ToString('o')}
})
$parentId=$null
try {
  $rows=@(Get-CimInstance -ClassName Win32_Process -Filter "Name='NWReceive.exe'" -Property ProcessId,ParentProcessId -ErrorAction Stop)
  if($rows.Count -eq 1 -and ($apps | Where-Object name -eq NWReceive).id -eq $rows[0].ProcessId){$parentId=$rows[0].ParentProcessId}
} catch {}
[pscustomobject]@{apps=$apps;parent=$parentId;session=[Diagnostics.Process]::GetCurrentProcess().SessionId}|ConvertTo-Json -Depth 4 -Compress
`;
function run(exe,args) {
  try {
    return execFileSync(path.join(process.env.SystemRoot,'System32',exe),args,
      {encoding:'utf8',windowsHide:true,timeout:12000,maxBuffer:4*1024*1024,stdio:['ignore','pipe','pipe']});
  } catch { throw Error('LOCAL_PROCESS_DATA_UNAVAILABLE'); }
}
function inventory() {
  if(process.platform!=='win32') throw Error('WINDOWS_REQUIRED');
  const data=JSON.parse(run('WindowsPowerShell/v1.0/powershell.exe',['-NoProfile','-NonInteractive','-Command',query]).replace(/^\uFEFF/,''));
  const apps=data.apps.filter(x=>x.name.toLowerCase()==='printexp_x64');
  const receivers=data.apps.filter(x=>x.name.toLowerCase()==='nwreceive');
  if(apps.length!==1) throw Error(apps.length?'PRINTEXP_AMBIGUOUS':'PRINTEXP_NOT_RUNNING');
  const app=apps[0], rx=receivers.length===1?receivers[0]:null;
  if(!app.exe||app.session!==data.session) throw Error('PRINTEXP_SESSION_UNKNOWN');
  const root=path.dirname(fs.realpathSync(app.exe));
  function matches(proc,name) {
    if(!proc?.exe || proc.session!==data.session) return false;
    const expected=core.confined(root,name+'.exe');
    return fs.realpathSync(proc.exe).toLowerCase()===expected.toLowerCase() &&
           core.fileHash(expected)===pinned[name];
  }
  if(!matches(app,'PrintExp_X64')) throw Error('PRINTEXP_BUILD_NOT_REVIEWED');
  const result={root,app,rx,ready:false,reason:'RECEIVER_NOT_RUNNING'};
  if(!rx) return {...result,reason:receivers.length?'RECEIVER_AMBIGUOUS':result.reason};
  if(!matches(rx,'NWReceive')) return {...result,reason:'RECEIVER_BUILD_OR_LOCATION_CHANGED'};
  const config=core.confined(root,'Project.ini');
  if(!fs.statSync(config).isFile()||fs.statSync(config).size>2097152) throw Error('PROJECT_INI_INVALID');
  const raw=fs.readFileSync(config), rows=ini.parseIni(raw);
  if(ini.one(rows,'TCP_IP','PORT')!=='9100') return {...result,reason:'PORT_CONFIG_MISMATCH'};
  const tcp=run('netstat.exe',['-ano','-p','tcp']).split(/\r?\n/).map(x=>x.trim().split(/\s+/))
    .filter(a=>a.length===5 && a[0]==='TCP' && a[1].endsWith(':9100'));
  const listeners=tcp.filter(a=>a[3]==='LISTENING');
  if(listeners.length!==1 || !['127.0.0.1:9100','0.0.0.0:9100'].includes(listeners[0][1]) ||
     Number(listeners[0][4])!==rx.id) return {...result,reason:'LISTENER_NOT_VERIFIED'};
  result.listening=true;
  if(data.parent!==app.id || !(Date.parse(rx.started)>=Date.parse(app.started)))
    return {...result,reason:data.parent==null?'RECEIVER_PARENT_UNAVAILABLE':'RECEIVER_PARENT_MISMATCH'};
  result.parentVerified=true;
  if(tcp.some(a=>!['LISTENING','TIME_WAIT'].includes(a[3]))) return {...result,reason:'RECEIVER_IN_USE'};
  const binding=core.hash(JSON.stringify([root,app.id,app.started,rx.id,rx.started,core.hash(raw)]));
  return {...result,ready:true,reason:null,binding};
}
function requireTarget(binding) {
  const target=inventory();
  if(!target.ready) throw Error(target.reason);
  if(binding!==undefined && binding!==target.binding) throw Error('PRINTEXP_INSTANCE_OR_CONFIG_CHANGED');
  return target;
}
module.exports={inventory,requireTarget};
