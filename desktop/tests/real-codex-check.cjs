// Opt-in compatibility check against an installed CLI. It initializes a thread
// and discovers local MCP tools; it never starts an inference turn or logs in.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { CodexService } = require('../dist/codex.js');

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensemble-real-codex-'));
  const agents = [];
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/auth/me') return res.end(JSON.stringify({ user: { id: 'test-user', name: 'Test' } }));
    if (req.url === '/api/agent/context') return res.end(JSON.stringify({ workspace: { id: 'test-workspace', name: 'Protocol check' } }));
    if (req.method === 'POST') {
      agents.push({ id: 'test-agent', ownerId: 'test-user', scopes: ['read', 'propose'] });
      return res.end(JSON.stringify({ agent: agents[0], token: 'wam_protocolcheck' }));
    }
    res.end(JSON.stringify({ agents }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const service = new CodexService({
    dataDir: dir, bridgePath: path.join(__dirname, '../dist/mcp-bridge.cjs'), nodeExecutable: process.execPath,
    executable: () => process.env.CODEX_BIN || 'codex',
    auth: { credentials: async () => ({ id: 'test-local-account', token: 'not-a-real-token-no-inference' }) },
    context: () => ({ serverURL: `http://127.0.0.1:${server.address().port}`, token: 'test-session' }),
    getSecret: () => null, setSecret: () => {}, event: () => {},
  });
  try {
    const models = await service.models('test-workspace');
    assert.ok(models.length, 'Codex model catalog is available');
    const session = [...service.sessions.values()][0];
    const result = await session.rpc.call('thread/start', { model: models[0].id, approvalPolicy: 'never', sandbox: 'read-only' });
    const inventory = await session.rpc.call('mcpServerStatus/list', { threadId: result.thread.id });
    const bridge = inventory.data.find((s) => s.name === 'nsemble');
    assert.ok(bridge, 'Ensemble MCP bridge is registered');
    assert.equal(bridge.toolsError, null);
    assert.equal(Object.keys(bridge.tools).length, 6, 'All six Ensemble tools discovered');
    console.log('Installed Codex: initialized, model catalog loaded, thread created, and six Ensemble MCP tools discovered. No model turn started.');
  } finally { service.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
