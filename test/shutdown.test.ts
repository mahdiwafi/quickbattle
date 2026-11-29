import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io as client } from 'socket.io-client';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForHealth(port: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await wait(50);
  }
  throw new Error('server never became healthy');
}

test('SIGTERM exits promptly even with a client connected', async () => {
  const port = 3250 + Math.floor(Math.random() * 200);
  const child = spawn('node', ['src/server/index.ts'], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  try {
    await waitForHealth(port);
    const sock = client(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true });
    await new Promise<void>((r) => sock.on('connect', () => r()));

    const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
    child.kill('SIGTERM');
    const result = await Promise.race([exited, wait(3000).then(() => 'timeout' as const)]);
    sock.close();
    assert.notEqual(result, 'timeout', 'the server must not hang on live sockets');
  } finally {
    if (!child.killed) child.kill('SIGKILL');
  }
});
