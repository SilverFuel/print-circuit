// Owner-only connection check. Keep counters for this monitoring session.
// Never use raw network messages, OS errors, user labels or addresses in a report.
const sources = new Map([
  ['direct', {label:'Direct reply', group:'rediscovered'}],
  ['2021', {label:'Announcement on UDP 2021', group:'rediscovered'}],
  ['1990', {label:'Announcement on UDP 1990', group:'rediscovered'}],
  ['saved', {label:'Remembered address', group:'saved'}],
  ['studio', {label:'Studio address', group:'studio'}],
  ['fixed', {label:'Fixed address', group:'fixed'}]
]);

export function failure(reason) {
  if (/certificate/i.test(reason)) return 'Identity check failed';
  if (/refused access/i.test(reason)) return 'Access refused';
  if (/refused the status/i.test(reason)) return 'Status access refused';
  if (/timed out/i.test(reason)) return 'Connection timed out';
  if (/could not reach/i.test(reason)) return 'Printer unreachable';
  if (/refused the connection/i.test(reason)) return 'Connection refused';
  if (/stopped responding/i.test(reason)) return 'Stopped responding';
  return 'Connection lost';
}

function row(device, counts) {
  // parseStudio creates this label from the model table and an optional number.
  const label = device.row.label;
  const connected = device.status === 'connected';
  const source = sources.get(device.connectionSource);
  let state, detail = source?.label || 'Address found';
  if (connected) {
    counts[source?.group ?? 'other']++;
    state = 'Connected';
    if (device.telemetry?.readingAt == null) detail += ' · Waiting for a reading';
  } else if (device.status === 'disconnected') {
    state = failure(device.reason);
  } else if (device.status === 'connecting') {
    state = 'Connecting';
  } else {
    state = 'No address yet';
    detail = device.conflict ? 'Ignored a reply with conflicting addresses' :
      'No usable address from Studio or the network';
  }
  if (!connected && device.previousFailure && device.status !== 'disconnected') {
    detail += ' · Last attempt — ' + device.previousFailure;
  }
  return {label, state, detail, connected};
}

export class ConnectionCheck {
  ports = new Map();
  rounds = 0;
  sent = 0;
  denied = 0;
  failed = 0;
  adapter = 0;
  direct = 0;
  announcements = 0;
  unmatched = 0;
  outside = 0;
  rejected = 0;
  conflicts = 0;

  event(kind, key, status) {
    if (kind === 'port') this.ports.set(key, status);
    if (kind === 'round') {
      this.rounds++;
      this.adapter = 0;
    }
    if (['adapter','sent','denied','failed','outside','rejected'].includes(kind)) this[kind]++;
  }

  snapshot(devices, active) {
    // Count current connections once, independently of repeated network replies.
    const counts = {saved:0, rediscovered:0, studio:0, fixed:0, other:0};
    const rows = devices.filter(d => !d.hidden).map(d => row(d, counts)).sort((a,b) => a.connected - b.connected);
    const connected = rows.filter(r => r.connected).length;
    const title = connected + ' of ' + rows.length + ' connected';
    const lines = [];
    if (active) lines.push([2021,1990].map(p => 'UDP ' + p + ' ' + (this.ports.get(p) || 'starting')).join(' · '));
    if (this.rounds) {
      lines.push('Search rounds ' + this.rounds + ' · Requests sent ' + this.sent +
        ' · Blocked ' + this.denied + ' · Failed ' + this.failed);
    }
    if (this.rounds || this.announcements) {
      lines.push('Direct replies ' + this.direct + ' · Announcements ' + this.announcements +
        ' · Outside Studio list ' + this.unmatched);
    }
    if (this.rejected || this.outside) {
      lines.push('Ignored replies ' + this.rejected + ' (address conflicts ' + this.conflicts +
        ') · From another network ' + this.outside);
    }
    const missing = rows.some(r => r.state === 'No address yet');
    let advice;
    if (!rows.length) advice = 'Select the printers you want to monitor below.';
    else if (connected === rows.length) advice = 'All monitored printers are connected. Job details may arrive later.';
    else if (missing && this.rounds && !this.adapter) advice = 'No usable private network. Check your Wi-Fi or Ethernet connection.';
    else if (missing && (this.denied || [...this.ports.values()].includes('blocked'))) {
      advice = process.platform === 'darwin' ?
        'Check Print Circuit under System Settings → Privacy & Security → Local Network.' :
        'Check that Print Circuit can use your private network.';
    } else if (missing && this.failed && !this.sent) advice = 'Search requests could not go out. Check the network connection.';
    else if (missing) advice = 'Leave Studio open. Check that the missing printers are on the same network and Wi-Fi allows devices to reach each other.';
    else if (rows.some(r => r.state === 'Access refused')) advice = 'The printer answered. Check its saved access code in Studio.';
    else if (rows.some(r => r.state === 'Identity check failed')) advice = 'Check for an outdated fixed address. Print Circuit could not verify the printer.';
    else advice = 'Addresses found. Print Circuit will keep trying to connect.';
    return {title, counts, advice, lines, rows};
  }
}
