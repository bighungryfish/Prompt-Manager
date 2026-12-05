import { execFileSync } from 'node:child_process';
import { cp, copyFile, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const output = path.resolve(root, 'build');
const staging = await mkdtemp(path.join(output, '.standalone-'));
const payload = path.join(staging, 'mcp');
const filename = 'Prompt-Manager-MCP.zip';
try {
  await mkdir(path.join(payload, 'build'), { recursive: true });
  for (const name of ['server.cjs', 'THIRD-PARTY-LICENSES.txt']) {
    await copyFile(path.join(output, name), path.join(payload, 'build', name));
  }
  await cp(path.join(root, 'skills'), path.join(payload, 'skills'), { recursive: true });
  await copyFile(path.join(root, 'README.md'), path.join(payload, 'README.md'));
  await copyFile(path.resolve(root, '../LICENSE'), path.join(payload, 'LICENSE'));
  if (process.platform === 'win32') {
    execFileSync('tar.exe', ['-a', '-cf', filename, 'mcp'], { cwd: staging });
  } else {
    execFileSync('zip', ['-qr', filename, 'mcp'], { cwd: staging });
  }
  await rename(path.join(staging, filename), path.join(output, filename));
  console.log(path.join(output, filename));
} finally {
  if (path.dirname(staging) === output) await rm(staging, { recursive: true, force: true });
}
