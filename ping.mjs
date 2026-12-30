import childProcess from 'node:child_process';
import os from 'node:os';
import {win32} from 'node:path';
import {localIP} from './addresses.mjs';

const probes = 5;

function windowsReplies(output, ip) {
  // ping.exe includes destination-unreachable messages in its received count.
  // Check the numeric totals for completion, then count only actual echoes.
  // The labels are localized and the loss percentage can wrap to a new line.
  if (/^\s*(?:PING\s*:|General failure\.)/im.test(output)) return null;
  const lines = output.split(/\r?\n/);
  const totals = lines.find(line => !/TTL/i.test(line) && /=.*=.*=/.test(line));
  if (!totals || !output.includes('%')) return null;
  const [sent, reported, lost] = Array.from(totals.matchAll(/=\s*(\d+)/g), m => Number(m[1]));
  if (sent !== probes || reported + lost !== probes) return null;
  const replies = lines.filter(line => /\d+(?:\.\d+){3}/.test(line));
  if (replies.length < reported) return null;
  const received = replies.filter(line => /TTL\s*=\s*[1-9]\d*/i.test(line) &&
    line.match(/\d+(?:\.\d+){3}/)[0] === ip).length;
  return received <= reported ? received : null;
}

function unixReplies(output) {
  const totals = output.match(/^(\d+) packets transmitted, (\d+) (?:packets )?received, (?:.*?, )?(\d+(?:\.\d+)?)% packet loss/m);
  if (!totals || Number(totals[1]) !== probes || Number(totals[2]) > probes) return null;
  const received = Number(totals[2]);
  return Number(totals[3]) === (probes - received) * 100 / probes ? received : null;
}

// The monitor verifies the printer and owns cancellation. Never return the
// address, raw output or process error to the dashboard.
export async function pingPrinter(ip, {signal} = {}) {
  if (!localIP(ip) || signal?.aborted) return null;
  const platform = os.platform();
  const options = {signal, shell:false, windowsHide:true, timeout:10000, killSignal:'SIGKILL', maxBuffer:16384};
  let file, args;
  if (platform === 'win32') {
    const root = process.env.SystemRoot || 'C:\\Windows';
    if (!/^[A-Z]:\\/i.test(root)) return null;
    file = win32.join(root, 'System32', 'ping.exe');
    args = ['-4', '-n', String(probes), '-w', '1000', ip];
  } else if (platform === 'darwin' || platform === 'linux') {
    file = platform === 'darwin' ? '/sbin/ping' : '/bin/ping';
    options.env = {LC_ALL:'C'};
    // macOS takes milliseconds, Linux takes seconds.
    args = ['-n', '-q', '-c', String(probes), '-W', platform === 'darwin' ? '1000' : '1', ip];
  } else return null;

  try {
    const {error, stdout, stderr} = await new Promise(resolve => {
      childProcess.execFile(file, args, options, (error, stdout, stderr) => resolve({error, stdout, stderr}));
    });
    // No echo replies has its own exit status, distinct from a tool error.
    const noReply = platform === 'darwin' ? 2 : 1;
    if (signal?.aborted || stderr.trim() || error?.killed || error?.signal || (error && error.code !== noReply)) return null;
    const received = platform === 'win32' ? windowsReplies(stdout, ip) : unixReplies(stdout);
    if (received === null || (error && received !== 0)) return null;
    return {sent:probes, received};
  } catch {
    return null;
  }
}
