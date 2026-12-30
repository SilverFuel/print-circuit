// Only the host's IPC child may start a foreground Serve process. The
// supervisor keeps its ChildProcess handle until that exact child closes.
import {spawn} from 'node:child_process';
import {cliEnvironment,cliPath,serveArguments} from './tailscale.mjs';

if (process.send && process.connected && process.argv.length===4) {
  const command=serveArguments(Number(process.argv[2]),Number(process.argv[3]));
  let cli,started=false,stopping,timer,finished=false;

  function finish(reason) {
    if (finished) return;
    finished=true;
    clearTimeout(timer);
    if (process.connected) process.send(reason,()=>{
      if (process.connected) process.disconnect();
    });
  }
  function force() {
    if (cli && !finished && cli.exitCode===null && cli.signalCode===null) cli.kill('SIGKILL');
  }
  function interrupt() {
    if (cli.exitCode!==null || cli.signalCode!==null) return;
    cli.kill('SIGINT');
    timer=setTimeout(force,2500);
    timer.unref();
  }
  function stop(reason) {
    if (stopping || finished) return;
    stopping=reason;
    if (!cli) finish(reason);
    else if (started) interrupt();
  }

  process.once('disconnect',()=>stop('stopped'));
  for (const signal of ['SIGINT','SIGTERM','SIGHUP',process.platform==='win32'?'SIGBREAK':'SIGQUIT'])
    process.once(signal,()=>stop('supervisor-signaled'));
  // Also cover a synchronous JS exit or an uncaught exception. A forced OS
  // termination cannot run JS cleanup, so the host requires an explicit ack.
  process.once('exit',force);
  process.once('uncaughtExceptionMonitor',force);
  process.on('message',message=>{
    if (message==='stop') return stop('stopped');
    if (message!=='start' || cli || stopping || finished || !process.connected) return;
    try {
      cli=spawn(cliPath(),command,{shell:false,windowsHide:true,stdio:'ignore',env:cliEnvironment()});
    } catch { return finish('cli-start-failed'); }
    cli.once('spawn',()=>{
      started=true;
      if (stopping) interrupt();
    });
    // A failed spawn also emits close. A signal error alone does not prove
    // that the child is gone, so keep waiting for the actual close event.
    cli.on('error',()=>{if (started) stop('supervisor-signaled');});
    cli.once('close',()=>finish(!started?'cli-start-failed':stopping || 'cli-exit'));
  });
  process.send('ready',error=>{if (error) stop('stopped');});
}
