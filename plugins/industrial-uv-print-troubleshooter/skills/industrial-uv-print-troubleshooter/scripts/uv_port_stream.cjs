'use strict';
// Internal transport only. Caller supplies the gateway's scoped, single-use permit.
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const BLOCK = 2 * 1024 * 1024;
const HOST = '127.0.0.1', PORT = 9100;
const digest = data => crypto.createHash('sha256').update(data).digest();
class Blocked extends Error {}
function need(ok, reason) { if (!ok) throw new Blocked(reason); }

async function systemOutput(program, args, reason) {
  try {
    const base = process.env.SystemRoot;
    need(/^[a-z]:\\[^:]+$/i.test(base), reason);
    const result = await exec(path.join(base, 'System32', program), args, {
      windowsHide: true, timeout: 6000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8'
    });
    return result.stdout.trim();
  } catch { throw new Blocked(reason); }
}

async function localFile(file) {
  need(process.platform === 'win32' && typeof file === 'string' &&
    /^[A-Za-z]:[\\/]/.test(file) && path.extname(file).toLowerCase() === '.prn', 'LOCAL_PRN_REQUIRED');
  const parts = file.slice(3).split(/[\\/]/);
  for (const part of parts) {
    need(part && !/[<>:"|?*\x00-\x1f]|[. ]$/.test(part) &&
      !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(part), 'LOCAL_PRN_REQUIRED');
  }
  // Pass only the validated drive letter. Reject mapped network drives as well as UNC names.
  const drive = file.charAt(0);
  const type = await systemOutput('WindowsPowerShell\\v1.0\\powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', "[int]([IO.DriveInfo]::new('" + drive + ":\\').DriveType)"],
    'DRIVE_TYPE_UNKNOWN');
  need(['2', '3', '6'].includes(type), 'LOCAL_DRIVE_REQUIRED');
  let p = path.parse(file).root;
  for (const part of parts) {
    p = path.join(p, part);
    const s = await fs.lstat(p);
    need(!s.isSymbolicLink(), 'LINK_REJECTED');
  }
  need((await fs.lstat(file)).isFile(), 'LOCAL_PRN_REQUIRED');
  need((await fs.realpath(file)).toLowerCase() === path.normalize(file).toLowerCase(), 'PRN_PATH_CHANGED');
}

async function unchanged(file, handle, start) {
  for (const s of [await handle.stat({bigint:true}), await fs.lstat(file, {bigint:true})]) {
    need(s.isFile() && ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(k => s[k] === start[k]), 'PRN_CHANGED');
  }
}
async function readBlock(handle, buffer, offset, bytes) {
  const length = Math.min(bytes - offset, buffer.length);
  let n = 0;
  while (n < length) {
    const r = await handle.read(buffer, n, length - n, offset + n);
    need(r.bytesRead > 0, 'PRN_TRUNCATED');
    n += r.bytesRead;
  }
  return buffer.subarray(0, length);
}

async function ownedPeer(socket, receiverPid) {
  const bound = socket.localPort;
  need(Number.isInteger(bound) && bound > 0 && socket.localAddress === HOST &&
    socket.remoteAddress === HOST && socket.remotePort === PORT, 'UNEXPECTED_ENDPOINT');
  const output = await systemOutput('netstat.exe', ['-ano', '-p', 'tcp'], 'PEER_OWNER_UNAVAILABLE');
  const rows = output.split(/\r?\n/).map(line => line.trim().split(/\s+/));
  const client = HOST + ':' + bound, server = HOST + ':' + PORT;
  function owned(from, to, pid) {
    const match = rows.filter(r => r[0] === 'TCP' && r[1] === from && r[2] === to);
    return match.length === 1 && match[0].length === 5 &&
      match[0][3] === 'ESTABLISHED' && match[0][4] === String(pid);
  }
  need(owned(server, client, receiverPid) && owned(client, server, process.pid), 'PEER_OWNER_MISMATCH');
}

function transfer(socket, onConnected, writePayload) {
  return new Promise((resolve, reject) => {
    let settled = false, allQueued = false, verified = false, peerEnded = false;
    function fail(code) {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      socket.destroy();
      reject(new Blocked(code));
    }
    const deadline = setTimeout(() => fail('TRANSFER_TIMEOUT'), 300000);
    socket.setTimeout(30000, () => fail('SOCKET_TIMEOUT'));
    socket.on('error', () => fail('SOCKET_FAILED'));
    socket.once('end', () => {
      peerEnded = true;
      if (!allQueued) fail('EARLY_EOF');
    });
    socket.once('close', hadError => {
      if (settled) return;
      if (hadError || !peerEnded || !verified || !socket.writableFinished) return fail('EARLY_CLOSE');
      settled = true;
      clearTimeout(deadline);
      resolve();
    });
    socket.once('connect', async () => {
      onConnected();
      try {
        await writePayload(async (block, last) => {
          need(!settled && !socket.destroyed && !peerEnded, 'SOCKET_CLOSED');
          allQueued = last;
          // Never reuse this buffer until the previous write callback releases it.
          await new Promise((done, error) => socket.write(block, err => err ? error(err) : done()));
        });
        if (settled) return;
        verified = true;
        socket.end();
      } catch (e) { fail(e instanceof Blocked ? e.message : 'STREAM_FAILED'); }
    });
    // There is no response parser for this raw RIP channel. Never interpret data as an ACK.
    socket.resume();
    try { socket.connect({host:HOST, port:PORT, family:4, localAddress:HOST}); }
    catch { fail('CONNECT_FAILED'); }
  });
}

async function transmit({file, sha256, bytes, permit, receiverPid, expiresAt, binding} = {}) {
  require('./uv_core.cjs').checkPermit(permit, {action:'native_rip', file, sha256, bytes, receiverPid, expiresAt, binding});
  let handle, socket, connected = false;
  try {
    const until = typeof expiresAt === 'string' ? Date.parse(expiresAt) : expiresAt;
    const fresh = () => need(Number.isSafeInteger(until) && Date.now() < until, 'AUTHORIZATION_EXPIRED');
    fresh();
    need(Number.isSafeInteger(bytes) && bytes > 0 && typeof sha256 === 'string' &&
      /^[a-f0-9]{64}$/i.test(sha256) && Number.isSafeInteger(receiverPid) && receiverPid > 0, 'INVALID_RIP_SCOPE');
    await localFile(file);
    handle = await fs.open(file, 'r');
    const start = await handle.stat({bigint:true});
    need(start.isFile() && start.size === BigInt(bytes), 'PRN_SIZE_CHANGED');
    await unchanged(file, handle, start);
    const buffer = Buffer.allocUnsafe(Math.min(BLOCK, bytes)), hashes = [];
    const full = crypto.createHash('sha256');
    for (let offset = 0; offset < bytes; offset += BLOCK) {
      fresh();
      const block = await readBlock(handle, buffer, offset, bytes);
      full.update(block);
      hashes.push(digest(block));
    }
    need(full.digest('hex') === sha256.toLowerCase(), 'PRN_HASH_CHANGED');
    await unchanged(file, handle, start);
    need(require('./uv_hybrid.cjs').license(path.resolve(__dirname, '..')).code === 'LICENSE_OK', 'LICENSE_REQUIRED');
    need(require('./uv_port_target.cjs').requireTarget(binding).rx.id === receiverPid, 'RECEIVER_CHANGED');
    fresh();
    socket = new net.Socket({allowHalfOpen:true});
    await transfer(socket, () => { connected = true; }, async write => {
      await ownedPeer(socket, receiverPid);
      await unchanged(file, handle, start);
      for (let offset = 0; offset < bytes; offset += BLOCK) {
        const block = await readBlock(handle, buffer, offset, bytes);
        need(digest(block).equals(hashes[offset / BLOCK]), 'PRN_BLOCK_CHANGED');
        // The approval must be current at first write. Do not truncate an ongoing job at expiry.
        if (offset === 0) fresh();
        await write(block, offset + block.length === bytes);
      }
      await unchanged(file, handle, start);
    });
    need(socket.bytesWritten === bytes, 'BYTE_COUNT_MISMATCH');
    return {transport:'complete', bytes, application:'unverified', physical:'unknown', automaticRetry:false};
  } catch (e) {
    const code = e instanceof Blocked ? e.message : 'RIP_PREFLIGHT_FAILED';
    const count = socket?.bytesWritten || 0;
    const outcome = connected || count ? 'unknown_no_auto_retry' : 'not_sent';
    throw Object.assign(new Error(outcome === 'not_sent' ? code : outcome),
      {code, outcome, transport:outcome, bytes:count, bytesWritten:count, automaticRetry:false});
  } finally {
    if (socket) socket.destroy();
    if (handle) await handle.close().catch(() => {});
  }
}

module.exports = {transmit,localFile};
