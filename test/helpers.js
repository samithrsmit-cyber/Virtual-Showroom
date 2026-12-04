import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

// 1x1 PNG
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
// Minimal JPEG header bytes (signature check only)
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);

export function memoryLog() {
  const lines = [];
  const push = (...a) => lines.push(a.join(' '));
  return { lines, info: push, warn: push, error: push };
}

export async function startApp(drafter, log = memoryLog(), extra = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'showroom-'));
  const server = await createApp({ drafter, dataDir, log, ...extra });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    log,
    dataDir,
    async close() {
      await new Promise((r) => server.close(r));
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
