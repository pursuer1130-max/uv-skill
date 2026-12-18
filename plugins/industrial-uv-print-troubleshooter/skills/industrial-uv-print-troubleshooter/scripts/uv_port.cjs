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
// Studio only manages offline work. Transfer remains exclusively in the existing plan/confirm/submit path.
const io=require('node:fs'), crypt=require('node:crypto');
const studioRoot=path.join(require('node:os').homedir(),'AppData','Local','UVSkill','studio');
function check(ok,code){if(!ok)throw Error(code);}
function directory(id){
  check(typeof id==='string' && /^[0-9a-f]{32}$/.test(id),'INVALID_STUDIO_ID');
  const dir=path.join(studioRoot,id);
  for(let d=dir;d!==path.dirname(d);d=path.dirname(d)){
    if(io.existsSync(d))check(!io.lstatSync(d).isSymbolicLink(),'LINK_REJECTED');
  }
  return dir;
}
function exportCopy(out){
  // No application launch, menu input or focus changes. Save only a new copy of the sole open document.
  const ps=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script=String.raw`
    $ErrorActionPreference='Stop'
    if(@(Get-Process -Name Photoshop).Count -ne 1){throw 'PS_INSTANCE'}
    $p=[Runtime.InteropServices.Marshal]::GetActiveObject('Photoshop.Application')
    $js='(function(){if(app.documents.length!==1)throw Error("DOC_COUNT");var doc=app.activeDocument;var dest=new File('+ $env:UV_STUDIO_JSON +');if(dest.exists)throw Error("EXISTS");var opt=new TiffSaveOptions();opt.alphaChannels=true;opt.spotColors=true;opt.layers=false;opt.embedColorProfile=true;opt.imageCompression=TIFFEncoding.NONE;doc.saveAs(dest,opt,true,Extension.LOWERCASE);return dest.exists?"COPY_OK":"UNKNOWN";})()'
    $p.DoJavaScript($js)
  `;
  const r=require('node:child_process').spawnSync(ps,['-NoProfile','-NonInteractive','-Command',script],
    {env:{...process.env,UV_STUDIO_JSON:JSON.stringify(out.replaceAll('\\','/'))},encoding:'utf8',windowsHide:true,timeout:90000});
  check(r.status===0 && r.stdout.trim()==='COPY_OK' && io.existsSync(out),'PS_COPY_UNCONFIRMED');
}
function saveState(dir,state){
  const temp=path.join(dir,crypt.randomUUID()+'.tmp');
  io.writeFileSync(temp,JSON.stringify(state),{flag:'wx'});
  io.renameSync(temp,path.join(dir,'state.json'));
}
function loadState(dir,id){
  const f=path.join(dir,'state.json');
  check(io.lstatSync(f).isFile()&&io.statSync(f).size<32768,'INVALID_STATE');
  const state=JSON.parse(io.readFileSync(f,'utf8'));
  check(state.id===id,'JOB_MISMATCH');
  return state;
}
function summary(s){return {id:s.id,status:s.status,preflight:s.preflight,bytes:s.bytes,ripSha256:s.ripSha256};}
async function studio(op,args){
  if(op==='queue'){
    check(!args.length,'INVALID_ARGUMENTS');
    if(!io.existsSync(studioRoot))return {jobs:[]};
    const ids=io.readdirSync(studioRoot).filter(x=>/^[0-9a-f]{32}$/.test(x));
    const rows=ids.map(id=>{try{const s=loadState(directory(id),id);return {id,status:s.status,updated:s.updated};}
      catch{return {id,status:'review_required'};}});
    return {total:rows.length,jobs:rows.sort((a,b)=>(b.updated||0)-(a.updated||0)).slice(0,12)};
  }
  const create=['ps-copy','prepare'].includes(op);
  const id=create?crypt.randomBytes(16).toString('hex'):args[0];
  const dir=directory(id), tiff=path.join(dir,id+'.tif');
  if(create){
    check(args.length===(op==='prepare'?1:0),'INVALID_ARGUMENTS');
    io.mkdirSync(studioRoot,{recursive:true});io.mkdirSync(dir);
    saveState(dir,{id,status:'review_required',updated:Date.now()});
    if(op==='ps-copy')exportCopy(tiff);
    else{
      const source=args[0];
      check(/^[a-z]:[\\/]/i.test(source)&&/\.tiff?$/i.test(source)&&io.lstatSync(source).isFile(),'TIFF_REQUIRED');
      io.copyFileSync(source,tiff,io.constants.COPYFILE_EXCL);
    }
    const a=artwork.inspect(tiff);
    const state={id,status:a.status==='dpi_ready'?'prepared':'artwork_review',preflight:a.status,
      artworkHash:a.sha256,updated:Date.now()};
    saveState(dir,state);
    return {...summary(state),width:a.width,height:a.height,dpi:a.dpi,warnings:a.artworkWarnings};
  }
  check(args.length===(op==='collect-prn'?2:1),'INVALID_ARGUMENTS');
  if(op==='job')return summary(loadState(dir,id));
  const lock=path.join(dir,'busy');
  io.writeFileSync(lock,String(process.pid),{flag:'wx'});
  try{
    const s=loadState(dir,id);
    if(op==='hold'){
      check(['prepared','artwork_review','rip_review'].includes(s.status),'NOT_HOLDABLE');
      s.previous=s.status;s.status='held';
    }else if(op==='release'){
      check(s.status==='held'&&['prepared','artwork_review','rip_review'].includes(s.previous),'NOT_HELD');
      s.status=s.previous;delete s.previous;
    }else if(op==='withdraw'){
      check(['prepared','held','artwork_review','rip_review'].includes(s.status),'NOT_WITHDRAWABLE');
      s.status='withdrawn';
    }else if(op==='collect-prn'){
      check(s.status==='prepared','JOB_NOT_PREPARED');
      check(artwork.inspect(tiff).sha256===s.artworkHash,'ARTWORK_CHANGED');
      const f=args[1];
      check(path.basename(f).toLowerCase()===id+'.prn','EXPECTED_JOB_PRN_REQUIRED');
      await require('./uv_port_stream.cjs').localFile(f);
      const h=require('./uv_hybrid.cjs');
      const a=await h.inspectFile(f);
      check(a.kind==='receiver-specific'&&a.mtimeMs>=io.statSync(tiff).mtimeMs,'RIP_OUTPUT_NOT_CURRENT');
      await new Promise(resolve=>setTimeout(resolve,1200));
      const b=await h.inspectFile(f);
      check(a.bytes===b.bytes&&a.sha256===b.sha256&&a.mtimeMs===b.mtimeMs,'RIP_STILL_CHANGING');
      s.ripSha256=b.sha256;s.bytes=b.bytes;s.status='rip_review';
    }else throw Error('UNKNOWN_STUDIO_ACTION');
    s.updated=Date.now();saveState(dir,s);return summary(s);
  }finally{io.unlinkSync(lock);}
}

async function command([op='status',...argv]) {
  startup();
  return runOperation(op,argv);
}
async function runOperation(op,argv) {
  const requireArgs=(min,max=min)=>{
    if(argv.length<min || argv.length>max) throw Error('INVALID_ARGUMENTS');
  };
  switch(op) {
    case 'ps-proof': {
      requireArgs(2);
      const files=argv.map(f=>{
        check(/^[a-z]:[\\/]/i.test(f)&&/\.(png|tiff?)$/i.test(f)&&io.statSync(f).isFile(),'LOCAL_PROOF_REQUIRED');
        return path.resolve(f).replaceAll('\\','/');
      });
      const folder=path.join(studioRoot,'proofs',crypt.randomUUID());
      io.mkdirSync(folder,{recursive:true});
      const script=`
        $ErrorActionPreference='Stop'
        $p=[Runtime.InteropServices.Marshal]::GetActiveObject('Photoshop.Application')
        $js='(function(paths){var a,b,prev=app.displayDialogs;
        if(app.documents.length)throw Error("DOCS_OPEN");
        try{
          app.displayDialogs=DialogModes.NO;
          a=app.open(new File(paths[0]));
          b=app.open(new File(paths[1]));
          var w=a.width.as("px"),h=a.height.as("px"),bw=b.width.as("px"),bh=b.height.as("px");
          if(Math.abs(w*bh/h/bw-1)>0.0005||b.layers.length!==1)throw Error("CANVAS");
          if(w!==bw||h!==bh)b.resizeImage(UnitValue(w,"px"),UnitValue(h,"px"),a.resolution,ResampleMethod.BICUBIC);
          else b.resizeImage(undefined,undefined,a.resolution,ResampleMethod.NONE);
          if(a.mode===DocumentMode.CMYK)b.changeMode(ChangeMode.CMYK);
          else if(a.mode===DocumentMode.RGB)b.changeMode(ChangeMode.RGB);
          else throw Error("MODE");
          var layer=b.activeLayer.duplicate(a,ElementPlacement.PLACEATBEGINNING);
          b.close(SaveOptions.DONOTSAVECHANGES);b=null;
          app.activeDocument=a;
          a.layers[0].name="Registration check - review only";
          a.layers[0].opacity=50;
          var file=new File(paths[2]+"/proof.psd"),opt=new PhotoshopSaveOptions();
          opt.layers=true;opt.alphaChannels=true;opt.spotColors=true;
          if(file.exists)throw Error("EXISTS");
          a.saveAs(file,opt,true,Extension.LOWERCASE);
          var count=a.layers.length;
          a.flatten();a.changeMode(ChangeMode.RGB);
          a.resizeImage(UnitValue(1100,"px"),undefined,undefined,ResampleMethod.BICUBIC);
          a.saveAs(new File(paths[2]+"/preview.png"),new PNGSaveOptions(),true,Extension.LOWERCASE);
          return "OK "+w+" "+h+" "+count+" "+bw+" "+bh;
        }finally{try{if(b)b.close(SaveOptions.DONOTSAVECHANGES);}finally{try{if(a)a.close(SaveOptions.DONOTSAVECHANGES);}finally{app.displayDialogs=prev;}}}
        })('+ $env:UV_PROOF +')'
        $p.DoJavaScript($js)
      `;
      const r=require('node:child_process').spawnSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],
        {env:{...process.env,UV_PROOF:JSON.stringify([...files,folder.replaceAll('\\','/')])},encoding:'utf8',windowsHide:true,timeout:180000});
      check(r.status===0&&/^OK /.test(r.stdout)&&['proof.psd','preview.png'].every(f=>io.statSync(path.join(folder,f)).size>0),'PS_PROOF_UNCONFIRMED');
      return {folder,dimensionsAndLayers:r.stdout.trim(),productionReady:false};
    }

    case 'frame':
    case 'vision': {
      if(op==='frame'){
        requireArgs(0);
        const apps=await runOperation('apps',[]);
        check(apps.PrintExp_X64===0 && apps.IKapCViewer===0 && apps.NWReceive===0,'CAMERA_OWNER_ACTIVE');
        argv=['single-frame'];
      }else requireArgs(3,5);
      const folder=path.join(studioRoot,'proofs',crypt.randomUUID());
      const py=path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe');
      const r=require('node:child_process').spawnSync(py,['-I','-B',path.join(__dirname,'uv_vision.py'),folder,...argv],
        {encoding:'utf8',windowsHide:true,timeout:120000});
      if(r.error)throw Error('VISION_'+r.error.code);
      if(r.status!==0)throw Error(r.stderr.match(/(?:ValueError|RuntimeError): ([A-Z_]+)\s*$/)?.[1]||'VISION_FAILED');
      return {...JSON.parse(r.stdout),folder};
    }

    case 'studio': {
      requireArgs(0);
      const result={};
      for(const name of ['apps','status','queue']){
        try{result[name]=await runOperation(name,[]);}
        catch(e){result[name]={unavailable:true,code:/^[A-Z_]+$/.test(e.message)?e.message:'READ_FAILED'};}
      }
      return result;
    }
    case 'ps-copy': case 'prepare': case 'queue': case 'job':
    case 'hold': case 'release': case 'withdraw': case 'collect-prn':
      return studio(op,argv);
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
      return {desktop:false,passive:['studio','apps','status','wait','receipt','queue','job'],sdk:['camera','frame'],offline:['vision','ps-proof','artwork','templates','digest','prepare','ps-copy','hold','release','withdraw','collect-prn'],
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
