'use strict';
// One reviewed, already rasterized job at a time. No UI or alternate transport.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const c = require('./uv_core.cjs');
const hybrid = require('./uv_hybrid.cjs');
const target = require('./uv_port_target.cjs');
const root = path.join(os.homedir(),'AppData','Local','UVSkill','port-jobs');
const action = 'submit_rip_local';
const adapter = 'PrintExp';
const registry = {registry:{PrintExp:{status:'see_native_binding'}}};
const required = ['formatVerified','receiverIsPrintSoftware','preparedMachine','queueReviewed',
  'idleVerified','interlocksReady','registrationVerified','outputReviewed'];
const details = ['printerModel','boardModel','source','protocol'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function need(ok,code){ if(!ok) throw Error(code); }
function fresh(iso,ms) {
  const age=Date.now()-Date.parse(iso);
  return Number.isFinite(age) && age>=0 && age<ms;
}
function validate(args) {
  need(args && args.host==='127.0.0.1' && args.port===9100 &&
    args.customerProducing===false && /^[a-f0-9]{64}$/.test(args.binding) &&
    Number.isInteger(args.receiverPid) && args.receiverPid>0,'NATIVE_SCOPE_REQUIRED');
  const e=args.evidence;
  need(e && required.every(k=>e[k]===true) && details.every(k=>typeof e[k]==='string' &&
    e[k].trim().length>1 && e[k].length<=240 && !/^(unknown|unverified|待核实|未知|示例|todo|<.*>)$/i.test(e[k].trim())),
    'CURRENT_MACHINE_AND_RIP_EVIDENCE_REQUIRED');
  need(fresh(e.observedAt,300000),'FRESH_SITE_EVIDENCE_REQUIRED');
  need(/^[a-f0-9]{64}$/.test(args.sha256) && e.ripSha256===args.sha256 &&
    Number.isSafeInteger(args.bytes) && args.bytes>0,'RIP_HASH_NOT_BOUND');
  const f=args.file;
  need(typeof f==='string' && /^[a-z]:[\\/]/i.test(f) && !/[:\x00-\x1f]/.test(f.slice(2)) &&
    /\.prn$/i.test(f) && fs.realpathSync(f)===f,'LOCAL_PRN_REQUIRED');
  c.confined(f,'.');
  const stat=fs.lstatSync(f);
  need(stat.isFile() && stat.nlink===1 && stat.size===args.bytes && stat.mtimeMs===args.mtimeMs,
    'RIP_FILE_CHANGED_OR_LINKED');
}
function location(id) {
  need(typeof id==='string' && uuid.test(id),'EXACT_PLAN_ID_REQUIRED');
  const ref=c.readJSON(c.confined(root,id+'.ref.json'));
  need(typeof ref.jobId==='string' && ref.jobId.startsWith('UV-') && uuid.test(ref.jobId.slice(3)),'INVALID_JOB_REF');
  const dir=c.confined(root,ref.jobId);
  const file=c.confined(dir,'plans/'+id+'.json');
  const p=c.readJSON(file);
  need(p.id===id && p.jobId===ref.jobId && p.request.action===action && p.request.adapter===adapter &&
    p.request.level==='PRINT_JOB' && p.mode==='PRODUCTION_MODE' && p.confirmationRequired===true &&
    p.computer===os.hostname() && c.fileHash(file)===ref.hash &&
    c.hash(JSON.stringify(p.request))===p.requestHash,'NATIVE_PLAN_MISMATCH');
  return {dir,file,p,approval:file+'.approval.json'};
}
function pendingFile(){ return c.confined(root,'pending.json'); }
function pending() {
  const file=pendingFile();
  if(!fs.existsSync(file)) return null;
  const id=c.readJSON(file).id;
  need(typeof id==='string' && uuid.test(id),'PENDING_RECEIPT_INVALID');
  return id;
}
function authorize(request,ctx) {
  need(ctx.mode==='PRODUCTION_MODE' && !ctx.customerProducing && ctx.preparedMachine===true &&
    request.adapter===adapter && request.action===action && request.level==='PRINT_JOB','NATIVE_ONLY');
  validate(request.args);
  const approval=ctx.confirmation;
  need(approval && typeof ctx.approvalFile==='string','GATE_HUMAN_CONFIRMATION_REQUIRED');
  const id=path.basename(ctx.approvalFile,'.json.approval.json');
  const loc=location(id);
  const p=loc.p;
  need(ctx.dir===loc.dir && ctx.job?.id===p.jobId && ctx.approvalFile===loc.approval &&
    c.fileHash(loc.file)===approval.planHash && p.requestHash===c.hash(JSON.stringify(request)) &&
    approval.requestHash===p.requestHash && approval.computer===p.computer &&
    typeof approval.operator==='string' && approval.operator.trim() &&
    approval.statement==='确认单次投递 '+id &&
    JSON.stringify(approval)===JSON.stringify(c.readJSON(loc.approval)),'NATIVE_APPROVAL_MISMATCH');
  need(fresh(p.createdAt,900000) && fresh(approval.timestamp,300000) &&
    Date.parse(approval.timestamp)>=Date.parse(p.createdAt) && Date.parse(p.expiresAt)>Date.now() &&
    Date.parse(approval.expiresAt)>Date.now(),'NATIVE_APPROVAL_EXPIRED');
  need(!pending(),'PREVIOUS_JOB_REVIEW_REQUIRED');
  return {allowed:true,simulated:false};
}
async function plan(file,evidenceFile) {
  need(!pending(),'PREVIOUS_JOB_REVIEW_REQUIRED');
  need(typeof file==='string' && /^[a-z]:[\\/]/i.test(file) && /\.prn$/i.test(file) &&
       !/[:\x00-\x1f]/.test(file.slice(2)),'LOCAL_PRN_REQUIRED');
  await require('./uv_port_stream.cjs').localFile(file);
  const f=fs.realpathSync(file);
  const info=await hybrid.inspectFile(f);
  need(info.kind==='receiver-specific','RAW_ARTWORK_REJECTED');
  const evidence=c.readJSON(evidenceFile);
  const allowed=[...required,...details,'observedAt','ripSha256'];
  need(evidence && Object.keys(evidence).every(k=>allowed.includes(k)),'EVIDENCE_FIELDS_INVALID');
  const rx=target.requireTarget();
  const args={file:f,bytes:info.bytes,mtimeMs:info.mtimeMs,sha256:info.sha256,
    host:'127.0.0.1',port:9100,receiverPid:rx.rx.id,binding:rx.binding,customerProducing:false,evidence};
  validate(args);
  fs.mkdirSync(root,{recursive:true});
  const {dir,job}=c.createJob(root);
  const result=await require('./uv_master.cjs').plan(dir,{adapter,action,args},'PRODUCTION_MODE',registry);
  const id=result.plan.id;
  c.writeJSON(c.confined(root,id+'.ref.json'),{jobId:job.id,hash:c.fileHash(result.file)});
  return {id,status:'awaiting_operator',sha256:args.sha256,bytes:args.bytes,
    validUntil:new Date(Math.min(Date.parse(result.plan.expiresAt),Date.parse(evidence.observedAt)+300000)).toISOString(),sent:false};
}
function confirm(id,operator,statement) {
  const loc=location(id);
  need(!pending() && !fs.existsSync(loc.file+'.attempted'),'JOB_ALREADY_ATTEMPTED_OR_PENDING');
  validate(loc.p.request.args);
  need(typeof operator==='string' && operator.trim().length>0 && operator.length<=80 &&
       statement==='确认单次投递 '+id,'EXPLICIT_OPERATOR_STATEMENT_REQUIRED');
  require('./uv_master.cjs').confirm(loc.file,operator,statement);
  return {id,status:'confirmed',sent:false};
}
async function submit(id) {
  const loc=location(id);
  need(!fs.existsSync(loc.file+'.attempted'),'ALREADY_ATTEMPTED_CHECK_RECEIPT');
  return require('./uv_master.cjs').execute(loc.file,{approvalFile:loc.approval,registry});
}
function receipt(id) {
  const loc=location(id);
  const f=loc.file+'.transport.json';
  const report=fs.existsSync(f)?c.readJSON(f):{};
  return {id,attempted:fs.existsSync(loc.file+'.attempted'),confirmed:fs.existsSync(loc.approval),
    transport:report.transport || (fs.existsSync(loc.file+'.attempted')?'unknown_no_auto_retry':'not_attempted'),
    bytes:report.bytes,application:'unverified',physical:'unknown',automaticRetry:false,reviewPending:pending()===id};
}
function settle(id,operator,statement) {
  const loc=location(id);
  need(pending()===id && typeof operator==='string' && operator.trim() && operator.length<=80 &&
        statement==='已核实队列及现场状态 '+id,'REVIEW_OF_EXACT_JOB_REQUIRED');
  need(fs.existsSync(loc.file+'.transport.json') || Date.now()-fs.statSync(pendingFile()).mtimeMs>900000,
       'TRANSFER_OUTCOME_PENDING');
  c.writeJSON(loc.file+'.review.json',{at:c.now(),operator,statement});
  fs.renameSync(pendingFile(),loc.file+'.reviewed-lock.json');
  return {id,status:'operator_review_recorded',sent:false};
}
function claim(request,ctx) {
  authorize(request,ctx);
  const id=path.basename(ctx.approvalFile,'.json.approval.json');
  const loc=location(id);
  need(fs.existsSync(loc.file+'.attempted') && fs.existsSync(loc.approval+'.used'),
       'GATEWAY_MARKERS_REQUIRED');
  const a=request.args;
  need(hybrid.license(path.resolve(__dirname,'..')).code==='LICENSE_OK','LICENSE_REQUIRED');
  const rx=target.requireTarget(a.binding);
  need(rx.rx.id===a.receiverPid,'RECEIVER_CHANGED');
  const expiresAt=Math.min(Date.parse(loc.p.expiresAt),Date.parse(ctx.confirmation.expiresAt),
    Date.parse(a.evidence.observedAt)+300000);
  need(Date.now()<expiresAt,'NATIVE_APPROVAL_EXPIRED');
  // Exclusive file creation, shared between the maintenance source and each cache version.
  c.writeJSON(loc.file+'.claimed',{id,at:c.now()});
  c.writeJSON(pendingFile(),{id,at:c.now()});
  return {id,reportFile:loc.file+'.transport.json',scope:{action:'native_rip',file:a.file,
    sha256:a.sha256,bytes:a.bytes,receiverPid:a.receiverPid,expiresAt,binding:a.binding}};
}
module.exports={validate,authorize,plan,confirm,submit,receipt,settle,pending,claim};
