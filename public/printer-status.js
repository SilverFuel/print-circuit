// Display only. A working connection does not tell us whether a job is running.
(() => {
  'use strict';
  const jobs = {printing:'Printing', preparing:'Preparing', paused:'Paused',
    idle:'Idle', finished:'Finished', failed:'Failed'};
  const labels = {...jobs, unknown:'Connected — Job Unknown', offline:'Offline',
    searching:'Searching', connecting:'Connecting', saved:'Monitoring off', lost:'Reconnecting'};
  function key(d) {
    if (d.connection === 'live') return Object.hasOwn(jobs,d.state) ? d.state : 'unknown';
    return d.connection;
  }
  function group(k) {
    if (k === 'waiting' || k === 'stale') return 'unknown';
    if (k === 'unseen' || k === 'disconnected') return 'offline';
    return k;
  }
  const connected = d => ['live','waiting','stale'].includes(d.connection);
  const label = k => Object.hasOwn(labels,group(k)) ? labels[group(k)] : 'Checking';
  const connection = d => d.connection === 'live' && key(d) !== 'unknown' ? 'Connected' : label(key(d));
  window.CircuitStatus = Object.freeze({key, group, connected, label, connection});
})();
