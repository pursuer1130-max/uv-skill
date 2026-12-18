'use strict';
// CLI only. Never exposes a listening control socket or starts any vendor application.
const path=require('node:path');
// Windows PowerShell must resolve its built-in modules even when launched from PowerShell 7.
if(process.platform==='win32') process.env.PSModulePath=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/Modules');
const jobs=require('./uv_port_job.cjs');
const target=require('./uv_port_target.cjs');
const events=require('./uv_port_events.cjs');
const artwork=require('./uv_fast_preflight.cjs');
const unsupported=['scan','fit','model','verify','print','pause','resume','cancel','clean','z','launch'];
function startup() {
  const skill=path.resolve(__dirname,'..');
  // Windows PowerShell 5.1 rejects some installed paths longer than MAX_PATH.
  const fs=require('node:fs'), crypto=require('node:crypto'), root=path.resolve(skill,'../..');
  const index=JSON.parse(fs.readFileSync(path.join(root,'maintenance/site-20260916/integrity.json'),'utf8'));
  if(!index.files?.length || index.version!==JSON.parse(fs.readFileSync(path.join(root,'.codex-plugin/plugin.json'),'utf8')).version ||
     !/^---\s*\r?\nname: industrial-uv-print-troubleshooter\s*\r?\n/.test(fs.readFileSync(path.join(skill,'SKILL.md'),'utf8')))
    throw Error('LOAD_CHECK_FAILED');
  for(const e of index.files){
    const f=path.resolve(root,e.path);
    if(!f.startsWith(root+path.sep)||!fs.realpathSync(f).toLowerCase().startsWith(root.toLowerCase()+path.sep)||
      crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')!==e.sha256.toLowerCase())throw Error('LOAD_CHECK_FAILED');
  }
  if(require('./uv_hybrid.cjs').license(skill).code!=='LICENSE_OK') throw Error('LICENSE_REQUIRED');
}
function brief(snapshot) {
  const row={cursor:snapshot.cursor,physical:'unknown'};
  for(const k of ['main','rip']) {
    const f=snapshot[k];
    row[k]=f.status==='observed'?f.events:f.status;
  }
  return row;
}
async function command([op='status',...argv]) {
  startup();
  const requireArgs=(min,max=min)=>{
    if(argv.length<min || argv.length>max) throw Error('INVALID_ARGUMENTS');
  };
  switch(op) {
    case 'camera': {
      requireArgs(0);
      const ps=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
      const query=String.raw`
        $ErrorActionPreference='Stop'
        $dll='C:\Program Files\I-TEK OptoElectronics\IKapLibrary\Dll\C\x64\IKapC.dll'
        if(!(Test-Path -LiteralPath $dll -PathType Leaf)){throw 'SDK_MISSING'}
        $env:PATH=(Split-Path -Parent $dll)+';'+$env:PATH
        Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class UVIKap {
 const string Lib=@"C:\Program Files\I-TEK OptoElectronics\IKapLibrary\Dll\C\x64\IKapC.dll";
 [DllImport(Lib)] public static extern uint ItkManInitialize();
 [DllImport(Lib)] public static extern uint ItkManGetDeviceCount(out uint count);
 [DllImport(Lib)] public static extern uint ItkManTerminate();
}
'@
        $init=[UVIKap]::ItkManInitialize()
        if($init -ne 0){@{stage='init';code=$init}|ConvertTo-Json -Compress;exit}
        try{[uint32]$count=0;$rc=[UVIKap]::ItkManGetDeviceCount([ref]$count)}
        finally{$end=[UVIKap]::ItkManTerminate()}
        if($rc -ne 0 -or $end -ne 0){@{stage='enumerate';code=$rc;terminate=$end}|ConvertTo-Json -Compress;exit}
        @{visibleCameras=$count;opened=0;capture=$false}|ConvertTo-Json -Compress`;
      const result=require('node:child_process').spawnSync(ps,['-NoProfile','-NonInteractive','-Command',query],
        {windowsHide:true,encoding:'utf8',timeout:30000,cwd:process.env.SystemRoot});
      if(result.status!==0)throw Error('IKAP_SDK_UNAVAILABLE');
      const report=JSON.parse(result.stdout);
      if(report.stage)process.exitCode=1;
      return report;
    }
    case 'apps': {
      requireArgs(0);
      const ps=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
      const query=`
        $state=[ordered]@{}
        foreach($n in @('Photoshop','RIIN','IKapCViewer','PrintExp_X64','NWReceive')){
          $state[$n]=@(Get-Process -Name $n -ErrorAction SilentlyContinue).Count
        }
        if($state.Photoshop -eq 1){
          try {
            $app=[Runtime.InteropServices.Marshal]::GetActiveObject('Photoshop.Application')
            $state.photoshopVersion=[string]$app.Version
            $state.openDocuments=[int]$app.Documents.Count
          }catch{$state.photoshopCOM='unavailable'}
        }
        $state|ConvertTo-Json -Compress`;
      const r=require('node:child_process').spawnSync(ps,['-NoProfile','-NonInteractive','-Command',query],
        {windowsHide:true,encoding:'utf8',timeout:12000});
      if(r.status!==0)throw Error('APP_INVENTORY_UNAVAILABLE');
      return JSON.parse(r.stdout);
    }
    case 'status': {
      requireArgs(0);
      const t=target.inventory();
      return {app:'PrintExp',tcp9100:t.listening?'listening':'unverified',receiver:t.ready?'verified':t.reason,
        pending:jobs.pending(),...brief(events.snapshot(t.root))};
    }
    case 'wait': {
      requireArgs(1,2);
      const t=target.inventory();
      const r=await events.waitForChange(t.root,argv[0],Number(argv[1]??15));
      const after=target.inventory();
      if(t.app.id!==after.app.id || t.app.started!==after.app.started || after.root!==t.root)
        throw Error('PRINTEXP_INSTANCE_CHANGED');
      return r.changed?{changed:true,...brief(r)}:{changed:false,cursor:r.cursor};
    }
    case 'capabilities':
      requireArgs(0);
      return {desktop:false,passive:['apps','status','wait','receipt'],sdk:['camera'],offline:['artwork','templates','digest'],
        localRIP:['plan','confirm','submit','settle'],destination:'127.0.0.1:9100',nativeUnavailable:unsupported};
    case 'artwork': {
      requireArgs(1);
      const {status,width,height,dpi,artworkWarnings}=artwork.inspect(argv[0]);
      return {status,width,height,dpi,artworkWarnings};
    }
    case 'templates': {
      requireArgs(2,129);
      const list=artwork.templates(argv[0],argv.slice(1));
      return {filesChecked:list.length,needsReview:list.flatMap((v,i)=>v.issues.length||v.artworkWarnings.length?
        [{index:i+1,issues:v.issues,warnings:v.artworkWarnings}]:[]),recognition:'unverified'};
    }
    case 'digest': {
      requireArgs(1);
      const file=argv[0];
      if(!/^[a-z]:[\\/]/i.test(file)||!/\.prn$/i.test(file)||file.slice(2).includes(':'))throw Error('LOCAL_PRN_REQUIRED');
      await require('./uv_port_stream.cjs').localFile(file);
      const {kind,sha256,bytes}=await require('./uv_hybrid.cjs').inspectFile(file);
      if(kind!=='receiver-specific')throw Error('RAW_ARTWORK_REJECTED');
      return {sha256,bytes,format:'requires_rip_evidence'};
    }
    case 'plan': requireArgs(2);return jobs.plan(...argv);
    case 'confirm': requireArgs(3);return jobs.confirm(...argv);
    case 'submit': requireArgs(1);return jobs.submit(...argv);
    case 'receipt': requireArgs(1);return jobs.receipt(...argv);
    case 'settle': requireArgs(3);return jobs.settle(...argv);
    default: throw Error(unsupported.includes(op)?'NATIVE_COMMAND_UNAVAILABLE':'UNKNOWN_OPERATION');
  }
}
if(require.main===module) command(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r)))
  .catch(e=>{
    const message=String(e.message||'');
    const code=/^[A-Z][A-Z0-9_]{1,79}$/.test(message)?message:
      /^LICENSE_/.test(message)?'LICENSE_INVALID':e.code==='EEXIST'?'DUPLICATE_OR_PENDING':
      e.code==='ENOENT'?'REQUIRED_FILE_MISSING':e.code==='EACCES'||e.code==='EPERM'?'ACCESS_DENIED':'PORT_ACTION_BLOCKED';
    const submit=process.argv[2]==='submit';
    console.error(JSON.stringify({status:e.outcome==='unknown_no_auto_retry'?'unknown':'blocked',code:e.outcome?e.code:code,
      ...(submit?{transport:e.outcome||'check_receipt',automaticRetry:false}:{})}));
    process.exitCode=1;
  });
