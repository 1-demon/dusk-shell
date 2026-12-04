// Talks to helper/dusk-helper.exe (built from helper/helper.cs by helper/build.cmd) over stdin/stdout: call('vol') -> Promise of the result.
const { spawn } = require('child_process');
const path = require('path');

let proc, buf = '', nextId = 1;
const pending = new Map();

function start() {
  buf = '';
  proc = spawn(path.join(__dirname, 'helper', 'dusk-helper.exe'), [], { windowsHide: true });
  proc.stdin.on('error', () => {});   // writing to a helper that just died must not crash Dusk
  proc.on('error', () => {});   // a missing exe shows up as 'exit' below, which retries
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      const p = pending.get(msg.id); if (!p) continue;
      pending.delete(msg.id);
      msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error));
    }
  });
  proc.on('exit', () => {
    for (const p of pending.values()) p.reject(new Error('helper exited'));
    pending.clear();
    setTimeout(start, 2000);   // keep the helper alive if it crashes
  });
}

function call(cmd, arg) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    // a stuck request must not leave its caller (and the menu it opens) waiting forever
    const t = setTimeout(() => { pending.delete(id); reject(new Error('helper timeout: ' + cmd)); }, 8000);
    pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
    if (!proc?.stdin.writable) return pending.get(id).reject(new Error('helper not running'));
    proc.stdin.write(JSON.stringify({ id, cmd, arg }) + '\n');
  });
}

function stop() { proc?.removeAllListeners('exit'); proc?.kill(); }

module.exports = { start, call, stop };
