import { spawn } from 'node:child_process';

const processes = [];

function start(name, cwd) {
  const child = spawn('npm', ['--prefix', cwd, 'run', 'dev'], {
    stdio: 'inherit',
    shell: false,
  });
  processes.push({ child, name });

  child.on('exit', (code, signal) => {
    const tag = `${name} exited (${signal || code})`;
    if (code !== 0 && signal !== 'SIGINT') {
      console.error(tag);
      shutdown();
    }
  });
}

function shutdown() {
  for (const p of processes) {
    if (!p.child.killed) {
      p.child.kill('SIGINT');
    }
  }
}

start('server', 'server');
start('web', 'web');

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
