const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { CodexRpc, CodexService } = require('../dist/codex.js');
const fixture = path.join(__dirname, 'fake-codex.cjs');
const waitFor = async (predicate) => { const deadline = Date.now() + 5000; while (!predicate()) { if (Date.now() > deadline) throw Error('Timed out'); await new Promise((r) => setTimeout(r, 10)); } };

test('RPC distinguishes replies, rejects provider errors, declines local execution, and handles process death', async (t) => {
  const rpc = new CodexRpc(process.execPath, [fixture], process.env, os.tmpdir());
  t.after(() => rpc.close()); await rpc.start();
  await assert.rejects(rpc.call('fail'), /Expected fixture failure/);
  assert.equal((await rpc.call('approval')).decision, 'decline');
  await assert.rejects(rpc.call('exit'), /disconnected/i);
});

test('workspace attachment is scoped; conversations resume, stream, stop, and persist across restarts', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensemble-codex-test-'));
  const agents = [];
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer ensemble-user');
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/auth/me') return res.end(JSON.stringify({ user: { id: 'user-1', name: 'Luke' } }));
    if (req.url === '/api/workspaces/no-access') { res.writeHead(403); return res.end(JSON.stringify({ error: 'not a member' })); }
    if (req.method === 'POST') {
      let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
        const parsed = JSON.parse(body); assert.deepEqual(parsed.scopes, ['read', 'propose']);
        agents.push({ id: `agent-${agents.length}`, ownerId: 'user-1', scopes: parsed.scopes });
        res.end(JSON.stringify({ agent: agents.at(-1), token: 'wam_fixture' }));
      }); return;
    }
    res.end(JSON.stringify({ agents }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const secrets = new Map(); const spawned = []; const events = [];
  const options = {
    dataDir, bridgePath: path.join(__dirname, '../dist/mcp-bridge.cjs'), nodeExecutable: process.execPath,
    executable: () => process.execPath, auth: { credentials: async () => ({ id: 'account-1', token: 'oauth-access' }) },
    context: () => ({ serverURL: `http://127.0.0.1:${server.address().port}`, token: 'ensemble-user' }),
    getSecret: (k) => secrets.get(k), setSecret: (k, v) => secrets.set(k, v), event: (e) => events.push(structuredClone(e)),
    createRpc: (_bin, args, env, cwd) => { spawned.push({ args, env, cwd }); return new CodexRpc(process.execPath, [fixture], env, cwd); },
  };
  let service = new CodexService(options);
  // close() stops the fake Codex processes asynchronously (force-killed after
  // 1.5 s), and Windows won't remove a folder a running process is still in.
  // Retry the delete for up to 2 s, without blocking: a synchronous retry loop
  // would stop the very shutdown it is waiting for.
  t.after(async () => {
    service.close(); server.close();
    await fs.promises.rm(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  await assert.rejects(service.snapshot('no-access'), /not a member/);
  const [models] = await Promise.all([service.models('workspace-1'), service.snapshot('workspace-1')]);
  assert.equal(models[0].id, 'fixture-model'); assert.equal(agents.length, 1); assert.equal(spawned.length, 1);
  assert.equal(spawned[0].env.ACCESS_TOKEN, 'oauth-access');
  assert.equal(spawned[0].env.OPENAI_API_KEY, undefined);
  assert.match(spawned[0].env.CODEX_HOME, /runtimes/);
  assert.ok(spawned[0].args.some((arg) => arg === 'features.shell_tool=false'));
  await service.run('workspace-1', 'hello', 'fixture-model');
  await waitFor(() => events.some((e) => e.snapshot.items.some((i) => i.kind === 'done')));
  let state = await service.snapshot('workspace-1');
  assert.equal(state.items.find((i) => i.kind === 'assistant').body, 'Hello workspace 1');
  const thread = state.threadId;
  await service.run('workspace-1', 'wait', 'fixture-model');
  await assert.rejects(service.run('workspace-1', 'another', 'fixture-model'), /already responding/);
  await service.stop('workspace-1');
  await waitFor(() => events.at(-1).snapshot.running === false);
  state = await service.snapshot('workspace-1'); assert.equal(state.threadId, thread);
  assert.equal(state.items.some((i) => i.kind === 'error' && i.body === 'Stopped.'), true);
  assert.equal(state.items.filter((i) => i.kind === 'done').length, 1);
  // A teammate's pause, seen in a tool result, ends the run.
  await service.run('workspace-1', 'pause-me', 'fixture-model');
  await waitFor(() => events.at(-1).snapshot.items.some((i) => i.title === 'Run stopped' || i.title === 'Paused by a teammate') && events.at(-1).snapshot.running === false);
  state = await service.snapshot('workspace-1');
  assert.equal(state.items.some((i) => i.title === 'Paused by a teammate'), true);
  // A redirect ends the run and starts the owner's instruction in the same conversation.
  const finished = () => events.at(-1).snapshot.items.filter((i) => i.title === 'Done').length;
  const before = finished();
  await service.run('workspace-1', 'redirect-me', 'fixture-model');
  await waitFor(() => finished() === before + 1 && events.at(-1).snapshot.running === false);
  state = await service.snapshot('workspace-1');
  assert.equal(state.threadId, thread);
  assert.equal(state.items.some((i) => i.kind === 'user' && i.title === 'New task from you' && i.body === 'Summarize the plan'), true);
  assert.equal(state.items.some((i) => i.title === 'Redirected'), true);
  service.close(); service = new CodexService(options);
  state = await service.snapshot('workspace-1'); assert.equal(state.threadId, thread); assert.equal(state.running, false);
  assert.equal(agents.length, 1);
  state = await service.newThread('workspace-1'); assert.equal(state.threadId, undefined); assert.equal(state.items.length, 0);
});

test('the bundled MCP bridge exposes the real six workspace tools', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'ensemble-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, '../dist/mcp-bridge.cjs')], env: { ...process.env, WAM_AGENT_TOKEN: 'wam_test' } }));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((x) => x.name).sort(), ['wam_context', 'wam_list_proposals', 'wam_post_message', 'wam_propose', 'wam_read_doc', 'wam_read_events']);
  } finally { await client.close(); }
});
