import { writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

// Run after publishing the assets. Refuse to advertise partial releases.
const repo = 'bighungryfish/Prompt-Manager';
const tag = process.argv[2];
if (!/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag ?? '')) {
  throw Error('Usage: node updates/sync-stable.mjs vX.Y.Z');
}
const headers = {Accept:'application/vnd.github+json'};
if (process.env.GH_TOKEN) headers.Authorization = 'Bearer ' + process.env.GH_TOKEN;
const response = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', {
  headers, redirect:'error', signal:AbortSignal.timeout(20000)
});
if (!response.ok) throw Error('GitHub release request failed: ' + response.status);
const release = await response.json();
if (release.tag_name !== tag || release.draft || release.prerelease) throw Error('Expected the latest public stable tag ' + tag);
const assets = [
  'Prompt-Manager-Windows-x64-Setup.exe', 'Prompt-Manager-Windows-x64.zip',
  'Prompt-Manager-macOS-universal.pkg', 'Prompt-Manager-macOS-universal.zip', 'Prompt-Manager-MCP.zip'
].map(name => {
  const a = release.assets.find(asset => asset.name === name);
  if (a?.state !== 'uploaded' || !/^sha256:[0-9a-f]{64}$/.test(a.digest) || !Number.isSafeInteger(a.size) || a.size <= 0) {
    throw Error('Missing completed asset or SHA-256: ' + name);
  }
  return {name, state:a.state, size:a.size, digest:a.digest};
});
const target = new URL('./stable.json', import.meta.url);
const temp = new URL('./stable-' + randomUUID() + '.tmp', target);
try {
  await writeFile(temp, JSON.stringify({tag_name:tag, assets}, null, 2) + '\n', {flag:'wx'});
  await rename(temp, target);
} finally {
  await rm(temp, {force:true});
}
