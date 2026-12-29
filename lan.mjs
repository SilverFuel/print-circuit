import { isUtf8 } from 'node:buffer';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { isIPv4 } from 'node:net';
import os from 'node:os';
import tls from 'node:tls';

function privateAddress(ip) {
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function validSerial(value) {
  return typeof value === 'string' && /^[A-Za-z0-9]{6,32}$/.test(value);
}

function label(value = '') {
  return value.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ._()+-]/gu, '')
    .replace(/ +/g, ' ').trim().slice(0, 64);
}

const group = '239.255.255.250';
const printerType = 'urn:bambulab-com:device:3dprinter:1';
const searchPacket = [
  'M-SEARCH * HTTP/1.1', 'HOST:' + group + ':2021', 'MAN:"ssdp:discover"',
  'MX:1', 'ST:' + printerType, '', ''
].join('\r\n');
const ignore = () => {};

function announcement(data, ip, direct, track) {
  if (!privateAddress(ip) || data.length > 8192 || !isUtf8(data)) return;
  const [request, ...lines] = data.toString().split(/\r?\n/);
  const response = direct && /^HTTP\/1\.1 200 OK$/i.test(request);
  if (!response && !/^NOTIFY \* HTTP\/1\.1$/i.test(request)) return;
  const fields = new Map();
  for (const line of lines) {
    if (!line) break;
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    if (fields.has(key)) return;
    fields.set(key, line.slice(colon + 1).trim());
  }
  const serial = fields.get('usn');
  if (fields.get('nts')?.toLowerCase() === 'ssdp:byebye') return;
  if (fields.get(response ? 'st' : 'nt')?.toLowerCase() !== printerType || !validSerial(serial)) return;
  if (direct && fields.has('location') && fields.get('location') !== ip) {
    track('conflict', serial);
    return;
  }
  // Location and other advertised addresses are untrusted. Use only the sender.
  return { serial, ip, name: label(fields.get('devname.bambu.com')),
    model: label(fields.get('devmodel.bambu.com')) };
}

function discoveryWarning(port, error, multicast) {
  const prefix = port === 'search' ? 'Printer search' : 'UDP ' + port;
  if (error?.code === 'EACCES' || error?.code === 'EPERM') {
    if (process.platform === 'win32') {
      return prefix + ' may be busy or blocked. Check local network permissions. Retrying automatically.';
    }
    const help = process.platform === 'darwin'
      ? 'Check System Settings → Privacy & Security → Local Network for Print Circuit.'
      : 'Check local network permissions for Print Circuit.';
    return prefix + ' access denied. ' + help + ' Retrying automatically.';
  }
  if (!multicast && error?.code === 'EADDRINUSE') {
    return prefix + ' is busy. Looking for printers another way. You can leave Studio open.';
  }
  return prefix + (multicast ? ' is receiving broadcasts only.' : ' is unavailable.') +
    ' Retrying automatically.';
}

function adapters() {
  const result = new Map();
  try {
    for (const entry of Object.values(os.networkInterfaces()).flat()) {
      if (!entry.internal && privateAddress(entry.address)) result.set(entry.address, entry.netmask);
    }
  } catch { /* The network may be down. Check again on the next attempt. */ }
  return result;
}

// The default route may go through a VPN instead of the printer's LAN.
// Join the SSDP group on each private adapter using the same bound socket.
function multicastInterfaces(port) {
  if (port === 1990) {
    const addresses = adapters();
    if (addresses.size) return addresses.keys();
  }
  return [undefined]; // The OS chooses the interface.
}

// One blocked port must not interrupt the other listener or any live session.
function listen(port, onFound, onWarning, track) {
  let current, timer, stopped = false, warning = '';
  function report(message) {
    if (message === warning) return;
    warning = message;
    onWarning(message, port);
  }
  function close() {
    clearTimeout(timer);
    const socket = current;
    current = null;
    try { socket?.close(); } catch { /* May have failed before binding. */ }
  }
  function retry(error, next) {
    track('port', port, next !== bind ? 'broadcast only' : error?.code === 'EADDRINUSE' ? 'busy' :
      ['EACCES','EPERM'].includes(error?.code) ? 'blocked' : 'unavailable');
    timer = setTimeout(next, 5000);
    timer.unref();
    report(discoveryWarning(port, error, next !== bind));
  }
  function bind() {
    if (stopped) return;
    let socket;
    function failed(error) {
      if (stopped || current !== socket) return;
      close();
      retry(error, bind);
    }
    function join() {
      if (stopped || current !== socket) return;
      let joined = false, lastError;
      for (const address of multicastInterfaces(port)) {
        try {
          socket.addMembership(group, address);
          joined = true;
        } catch (error) { lastError = error; }
      }
      // Keep accepting broadcasts and retry only if every interface failed.
      if (joined) {
        track('port', port, lastError ? 'listening on some networks' : 'listening');
        report('');
      }
      else retry(lastError, join);
    }
    try {
      socket = current = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('error', failed);
      socket.on('message', (data, peer) => {
        if (current !== socket) return;
        const info = announcement(data, peer.address, false, track);
        if (info) onFound(info, String(port));
      });
      socket.bind(port, '0.0.0.0', join);
    } catch (error) {
      if (socket) failed(error);
      else retry(error, bind);
    }
  }
  bind();
  return () => { stopped = true; close(); };
}

// Studio can own the usual listening port. Ask only for Bambu printers and
// accept their replies on a temporary port on the same local network.
function ipv4Number(address) {
  return address.split('.').reduce((n, byte) => (n << 8) | Number(byte), 0);
}

function dotted(ip) {
  return [24, 16, 8, 0].map(shift => (ip >>> shift) & 255).join('.');
}

function search(onFound, onWarning, needed, track) {
  let stopped = false, delay = 5000, next, expiry, round = 0;
  const sockets = new Set();

  function close(socket) {
    if (!sockets.delete(socket)) return;
    try { socket.close(); } catch { /* Binding may have failed. */ }
  }
  function finish() {
    for (const socket of sockets) close(socket);
  }
  function attempt() {
    if (stopped) return;
    const missing = needed();
    next = setTimeout(attempt, missing ? delay : 5000);
    next.unref();
    if (!missing) return;
    delay = Math.min(delay * 2, 120000);
    // Alternate two Bambu-only requests, never a scan of individual hosts.
    const localBroadcast = ++round % 2 === 0;
    track('round');
    let sent = false, denied, open = true;
    function result(error) {
      if (stopped || !open) return;
      track(!error ? 'sent' : ['EACCES','EPERM'].includes(error.code) ? 'denied' : 'failed');
      if (!error) sent = true;
      else if (error.code === 'EACCES' || error.code === 'EPERM') denied = error;
    }
    // Re-read interfaces each time in case Wi-Fi came up after launch.
    for (const [address, netmask] of adapters()) {
      // Ignore incomplete configurations and point-to-point links.
      if (!isIPv4(netmask) || ['0.0.0.0', '255.255.255.255', '255.255.255.254'].includes(netmask)) continue;
      const mask = ipv4Number(netmask), network = ipv4Number(address) & mask;
      const broadcast = dotted(network | ~mask);
      if ((~mask & (~mask + 1)) !== 0 || !privateAddress(dotted(network)) || !privateAddress(broadcast)) continue;
      track('adapter');
      let socket;
      function send(host, configure, port = 2021, packet = searchPacket) {
        if (!sockets.has(socket)) return;
        try {
          configure();
          socket.send(packet, port, host, result);
        } catch (error) { result(error); }
      }
      try {
        socket = dgram.createSocket('udp4');
        sockets.add(socket);
        socket.on('error', error => { result(error); close(socket); });
        socket.on('message', (data, peer) => {
          if (!sockets.has(socket) || peer.address === address || !privateAddress(peer.address)) return;
          const source = ipv4Number(peer.address);
          if ((source & mask) !== network || source === network || source === (network | ~mask)) {
            track('outside');
            return;
          }
          const info = announcement(data, peer.address, true, track);
          if (info) onFound(info, 'direct');
          else track('rejected');
        });
        socket.bind(0, address, () => {
          const enableBroadcast = () => socket.setBroadcast(true);
          if (localBroadcast) {
            // A limited broadcast may leave on only the default interface.
            // Address this adapter's own LAN on both Bambu discovery ports.
            for (const port of [2021, 1990]) {
              const packet = ['M-SEARCH * HTTP/1.1', 'HOST: ' + group + ':' + port,
                'MAN: "ssdp:discover"', 'MX: 1', 'ST: ' + printerType, '', ''].join('\r\n');
              send(broadcast, enableBroadcast, port, packet);
            }
            return;
          }
          send(group, () => {
            socket.setMulticastInterface(address);
            socket.setMulticastTTL(1);
          });
          send('255.255.255.255', enableBroadcast);
        });
      } catch (error) { result(error); close(socket); }
    }
    expiry = setTimeout(() => {
      open = false;
      finish();
      onWarning(!sent && denied ? discoveryWarning('search', denied) : '', 'search');
    }, 3000);
    expiry.unref();
  }
  attempt();
  return () => {
    stopped = true;
    clearTimeout(next);
    clearTimeout(expiry);
    finish();
  };
}

export function discover(onFound, onWarning, needsSearch, track = ignore) {
  const stops = [2021, 1990].map(port => listen(port, onFound, onWarning, track));
  if (needsSearch) stops.push(search(onFound, onWarning, needsSearch, track));
  return () => { for (const stop of stops) stop(); };
}

// MQTT stays listen-only. The sole outgoing packets are CONNECT, SUBSCRIBE and PINGREQ.
function field(text) {
  const bytes = Buffer.from(text);
  return Buffer.concat([Buffer.from([bytes.length >> 8, bytes.length & 255]), bytes]);
}

function packet(type, ...parts) {
  const body = Buffer.concat(parts);
  const header = [type];
  let size = body.length;
  do {
    header.push((size & 127) | (size > 127 ? 128 : 0));
    size >>>= 7;
  } while (size);
  return Buffer.concat([Buffer.from(header), body]);
}

// Keep just one bounded frame in progress, even for byte-at-a-time input.
function decoder(consume) {
  let type, body, offset = 0, size = 0, shift = 0;
  return chunk => {
    let pos = 0;
    while (pos < chunk.length) {
      if (type === undefined) {
        type = chunk[pos++];
        continue;
      }
      if (!body) {
        const byte = chunk[pos++];
        size += (byte & 127) << shift;
        if (size > 1024 * 1024 || (shift && !byte)) throw new Error('Invalid packet size');
        if (byte & 128) {
          shift += 7;
          if (shift > 14) throw new Error('Invalid packet size');
          continue;
        }
        body = Buffer.allocUnsafe(size);
      }
      const count = chunk.copy(body, offset, pos, pos + size - offset);
      pos += count;
      offset += count;
      if (offset === size) {
        consume(type, body);
        type = body = undefined;
        offset = size = shift = 0;
      }
    }
  };
}

export function subscribe({ ip, serial, code, ca, onReport, onStatus }) {
  let socket, deadline, heartbeat, verified = false, pingPending = false;
  let phase = 'tls';
  function finish(reason) {
    if (phase === 'closed') return;
    phase = 'closed';
    clearTimeout(deadline);
    clearInterval(heartbeat);
    socket?.destroy();
    if (reason) onStatus('disconnected', reason);
  }
  const stop = () => finish();
  onStatus('connecting', '');
  if (!privateAddress(ip) || !validSerial(serial) || typeof code !== 'string'
      || !code.trim() || code.length > 128 || typeof ca !== 'string' || !ca.trim()) {
    finish('Check the printer address, serial, access code and certificate.');
    return stop;
  }
  const topic = field(`device/${serial}/report`);
  const certificateError = 'Could not verify the printer certificate.';

  function send(bytes) {
    try { socket.write(bytes); }
    catch { finish('Lost the printer connection.'); }
  }

  function receive(type, data) {
    if (phase === 'closed') return;
    if (phase === 'login' && type === 0x20 && data.length === 2 && data[0] === 0) {
      if (data[1]) return finish(data[1] === 4 || data[1] === 5
        ? 'Printer refused access. Check the access code.' : 'Printer refused the connection.');
      phase = 'subscription';
      return send(packet(0x82, Buffer.from([0, 1]), topic, Buffer.from([0])));
    }
    if (phase === 'subscription' && type === 0x90 && data.length === 3 && data.readUInt16BE() === 1) {
      if (data[2] !== 0) return finish('Printer refused the status subscription.');
      phase = 'reports';
      clearTimeout(deadline);
      heartbeat = setInterval(() => {
        if (pingPending) return finish('Printer stopped responding.');
        pingPending = true;
        send(Buffer.from([0xc0, 0]));
      }, 15_000);
      onStatus('connected', '');
      return;
    }
    if (phase === 'reports' && type === 0xd0 && !data.length && pingPending) {
      pingPending = false;
      return;
    }
    // A matching retained report can arrive before SUBACK (MQTT 3.8.4).
    if ((phase === 'subscription' || phase === 'reports') && (type === 0x30 || type === 0x31)) {
      if (!data.subarray(0, topic.length).equals(topic)) return;
      const payload = data.subarray(topic.length);
      if (!isUtf8(payload)) return;
      let report;
      try { report = JSON.parse(payload.toString()); } catch { return; }
      if (report && typeof report === 'object' && !Array.isArray(report)) onReport(report, type === 0x31);
      return;
    }
    finish('Unexpected printer response.');
  }

  try {
    socket = tls.connect({
      host: ip, port: 8883, ca, rejectUnauthorized: true, minVersion: 'TLSv1.2',
      // Node checks the chain first. Match the exact serial, never a wildcard.
      checkServerIdentity(_host, cert) {
        verified = false;
        try {
          verified = cert.subject?.CN === serial || new crypto.X509Certificate(cert.raw)
            .checkHost(serial, { subject: 'never', wildcards: false }) === serial;
        } catch { /* Missing or unreadable certificate. */ }
        if (!verified) return new Error(certificateError);
      }
    });
    deadline = setTimeout(() => finish('Printer connection timed out.'), 15_000);
    socket.on('error', error => finish(/CERT|ISSUER|SELF_SIGNED|VERIFY/.test(error.code)
      || error.message === certificateError ? certificateError : 'Could not reach the printer.'));
    socket.once('close', () => finish('Printer connection closed.'));
    socket.once('secureConnect', () => {
      if (phase === 'closed') return;
      if (!verified || !socket.authorized) return finish(certificateError);
      phase = 'login';
      const client = 'pr' + crypto.randomBytes(8).toString('hex');
      send(packet(0x10, field('MQTT'), Buffer.from([4, 0xc2, 0, 30]),
        field(client), field('bblp'), field(code)));
    });
    const read = decoder(receive);
    socket.on('data', chunk => {
      if (phase === 'closed') return;
      try { read(chunk); } catch { finish('Could not read the printer report.'); }
    });
  } catch { finish('Could not open a secure printer connection.'); }
  return stop;
}
