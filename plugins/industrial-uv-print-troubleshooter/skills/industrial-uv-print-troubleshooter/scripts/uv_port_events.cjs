'use strict';

// Passive PrintExp observations. The caller supplies the selected installation
// directory, never a path, file name or search expression from an HTTP request.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {performance} = require('node:perf_hooks');
const {setTimeout: delay} = require('node:timers/promises');
const logs = require('./uv_printexp_logs.cjs');
const families = {main: ['Log','main'], rip: ['RIP_SDK2','log']};
const MAX_TAIL = 64 * 1024;
const RECENT_MS = 120000;
const cache = new Map();

function fail(code) { throw Object.assign(new Error(code), {code}); }
function identity(st) { return [st.dev, st.ino, st.birthtimeNs].join('/'); }
function version(st) { return [identity(st), st.size, st.mtimeNs, st.ctimeNs].join('/'); }
function checked(target, directory) {
  const st = fs.lstatSync(target, {bigint:true});
  if (st.isSymbolicLink() || (directory ? !st.isDirectory() : !st.isFile() || st.nlink !== 1n)) fail('UNSAFE_LOG_PATH');
  return st;
}
function checkedDir(dir) {
  // Check ancestors first so a junction is rejected before touching its target.
  const parts = [];
  for (let p=dir; p!==path.dirname(p); p=path.dirname(p)) parts.unshift(p);
  let st = checked(path.parse(dir).root,true);
  for (const part of parts) st = checked(part,true);
  return st;
}
function dayKey(d) {
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('_');
}

// These installations use local civil time and a new dated file each day.
// Do not assign today's date to an old file, or pick a future file as current.
function latest(dir, today) {
  let day = '', name = '', future = false, count = 0;
  const stream = fs.opendirSync(dir);
  try {
    for (let entry; (entry = stream.readSync());) {
      if (++count > 4096) fail('LOG_DIRECTORY_LIMIT');
      const match = /^Log\[(\d{4}_\d{2}_\d{2})\]\.txt$/i.exec(entry.name);
      if (!match) continue;
      const [y,m,d] = match[1].split('_').map(Number);
      if (dayKey(new Date(y,m-1,d)) !== match[1]) continue;
      if (match[1] > today) { future = true; continue; }
      if (match[1] > day) { day = match[1]; name = entry.name; }
    }
  } finally { stream.closeSync(); }
  return {day,name,future};
}

function tail(file, expected) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const start = fs.fstatSync(fd,{bigint:true});
    if (!start.isFile() || start.nlink !== 1n || identity(start) !== identity(expected)) fail('LOG_ROTATED');
    const size = Number(start.size);
    if (!Number.isSafeInteger(size)) fail('LOG_SIZE_LIMIT');
    const head = Buffer.alloc(2);
    fs.readSync(fd,head,0,2,0);
    const bom = head.readUInt16BE(0);
    const encoding = bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : undefined;
    const end = encoding ? size - size % 2 : size;
    const pos = Math.max(0,end - MAX_TAIL);
    const bytes = Buffer.alloc(end - pos);
    if (fs.readSync(fd,bytes,0,bytes.length,pos) !== bytes.length) fail('LOG_ROTATED');
    const after = checked(file, false);
    if (identity(after) !== identity(start) || after.size < start.size) fail('LOG_ROTATED');
    // Cut off partial records before decoding so a split UTF-8 character
    // cannot select the GB18030 fallback for the rest of a valid buffer.
    const newline = Buffer.from(encoding === 'utf-16be' ? [0,10] : encoding ? [10,0] : [10]);
    const unit = newline.length;
    let first = 0, last = bytes.length;
    if (pos) {
      while (first < last && !bytes.subarray(first,first+unit).equals(newline)) first += unit;
      first += unit;
    }
    while (last > first && !bytes.subarray(last-unit,last).equals(newline)) last -= unit;
    if (last <= first) return [];
    const text = logs.decode(bytes.subarray(first,last),encoding).text;
    const complete = text.split(/\r?\n/).filter(s => s.length <= 4096 && /^\[\d{2}:\d{2}:\d{2}(?:[.:]\d{3})?\]/.test(s));
    const out = [], seen = new Set();
    for (const e of logs.classify(complete.join('\n')).events.reverse()) {
      if (seen.has(e.kind)) continue;
      seen.add(e.kind);
      out.unshift(e);
      if (out.length === 3) break;
    }
    return out;
  } finally { fs.closeSync(fd); }
}

function summarize(e, day, modified, now) {
  const item = {kind:e.kind, time:null, freshness:'unknown'};
  for (const k of ['pass','products','packet','reportedTotal']) {
    if (Number.isSafeInteger(e[k]) && e[k] >= 0) item[k] = e[k];
  }
  if (!e.time) return item;
  const [y,m,d] = day.split('_').map(Number);
  const [hh,mm,ss,ms=0] = e.time.split(/[.:]/).map(Number);
  const date = new Date(y,m-1,d,hh,mm,ss,ms);
  if (dayKey(date) !== day || date.getHours() !== hh || date.getMinutes() !== mm || date.getSeconds() !== ss) return item;
  item.time = date.toISOString();
  const age = now - date.getTime();
  if (modified > now + 2000 || age < 0 || date.getTime() > modified + 2000) item.freshness = 'clock_skew';
  else if (age > RECENT_MS) item.freshness = 'stale';
  else if (day === dayKey(new Date(modified))) item.freshness = 'recent';
  return item;
}

function family(dir, now) {
  try {
    const today = dayKey(new Date(now));
    const stamp = version(checkedDir(dir)) + today;
    let row = cache.get(dir);
    if (!row || row.stamp !== stamp) {
      row = {stamp,...latest(dir,today)};
      if (cache.size >= 4) cache.clear();
      cache.set(dir,row);
    }
    if (!row.name) return {status:row.future ? 'clock_skew' : 'no_daily_log'};
    const file = path.join(dir,row.name);
    const st = checked(file,false);
    const key = version(st);
    if (row.key !== key) {
      row.data = tail(file,st);
      row.key = key;
    }
    const modified = Number(st.mtimeMs);
    const events = row.data.map(e => summarize(e,row.day,modified,now));
    const status = row.future || modified > now + 2000 ? 'clock_skew' : events.length ? 'observed' : 'no_event_in_tail';
    return {status,events};
  } catch (err) {
    if (/^(?:OWNERSHIP_|LICENSE_)/.test(err.message)) fail('PORT_GUARD_REJECTED');
    if (err.code === 'ENOENT') return {status:'missing'};
    if (err.code === 'UNSAFE_LOG_PATH' || err.code === 'ELOOP') return {status:'unsafe_path'};
    if (err.code === 'LOG_ROTATED') return {status:'rotating'};
    if (err.code === 'LOG_DIRECTORY_LIMIT' || err.code === 'LOG_SIZE_LIMIT') return {status:'limit'};
    return {status:'unavailable'};
  }
}

function snapshot(appRoot) {
  if (typeof appRoot !== 'string' || !path.isAbsolute(appRoot) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(appRoot))) fail('LOCAL_APP_ROOT_REQUIRED');
  const now = Date.now();
  const result = {physical:'unknown'};
  for (const [name,parts] of Object.entries(families)) result[name] = family(path.resolve(appRoot,...parts),now);
  // Exclude polling time and raw file growth. Unrelated or partial records must
  // not wake a waiter, while a transition from recent to stale must wake it.
  result.cursor = createHash('sha256').update(path.resolve(appRoot)).update('\0').update(JSON.stringify(result)).digest('hex').slice(0,24);
  return result;
}

async function waitForChange(appRoot,cursor,seconds=15) {
  if (typeof cursor !== 'string' || !/^[a-f0-9]{24}$/.test(cursor)) fail('INVALID_CURSOR');
  if (!Number.isFinite(seconds) || seconds < 0) fail('INVALID_WAIT');
  const until = performance.now() + Math.min(seconds,45)*1000;
  for (;;) {
    const result = snapshot(appRoot);
    const changed = result.cursor !== cursor;
    const left = until - performance.now();
    if (changed || left <= 0) return {...result,changed};
    await delay(Math.min(1000,Math.ceil(left)));
  }
}

module.exports = {snapshot,waitForChange};
