const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('standalone MCP loads both adjacent skill resources over stdio', () => {
  const server = process.env.TEST_MCP_SERVER;
  assert.ok(server && path.isAbsolute(server), 'Set TEST_MCP_SERVER to the packaged server.cjs');
  const skills = ['optimize', 'evaluate'];
  const requests = skills.map((skill, id) => JSON.stringify({
    jsonrpc: '2.0', id, method: 'resources/read',
    params: { uri: 'prompt-manager://skills/' + skill }
  }));
  const proc = spawnSync(process.execPath, [server], {
    encoding: 'utf8', input: requests.join('\n') + '\n', timeout: 15000
  });
  assert.ifError(proc.error);
  assert.equal(proc.status, 0, proc.stderr);
  const replies = proc.stdout.trim().split('\n').map(line => JSON.parse(line));
  for (const [id, skill] of skills.entries()) {
    const reply = replies.find(message => message.id === id);
    assert.equal(reply?.result?.contents[0].uri, 'prompt-manager://skills/' + skill);
    assert.ok(reply.result.contents[0].text.trim().length > 0);
  }
});
