// Protocol fixture: no account, provider network requests, or model usage.
const readline = require('node:readline');
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
let thread = 'thread-fixture';
let turn = 0;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialized') return;
  if (msg.method === 'initialize') return send({ id: msg.id, result: { userAgent: 'fixture' } });
  if (msg.method === 'model/list') return send({ id: msg.id, result: { data: [{ model: 'fixture-model', displayName: 'Fixture model', isDefault: true }], nextCursor: null } });
  if (msg.method === 'thread/start' || msg.method === 'thread/resume') return send({ id: msg.id, result: { thread: { id: thread } } });
  if (msg.method === 'thread/unsubscribe') return send({ id: msg.id, result: {} });
  if (msg.method === 'turn/start') {
    turn++;
    send({ method: 'turn/started', params: { threadId: thread, turn: { id: `turn-${turn}` } } });
    send({ id: msg.id, result: { turn: { id: `turn-${turn}` } } });
    if (msg.params.input[0].text === 'wait') return;
    // A workspace tool call whose result carries a teammate's directive, then nothing: the run waits to be stopped.
    const directive = { 'pause-me': { state: 'paused', action: 'pause', seq: 7 }, 'redirect-me': { state: 'running', action: 'redirect', instruction: 'Summarize the plan', seq: 8 } }[msg.params.input[0].text];
    if (directive) {
      const result = { content: [{ type: 'text', text: JSON.stringify({ control: directive, events: [] }) }] };
      setTimeout(() => send({ method: 'item/completed', params: { threadId: thread, item: { type: 'mcpToolCall', id: `tool-${turn}`, tool: 'wam_read_events', result } } }), 10);
      return;
    }
    setTimeout(() => {
      send({ method: 'item/agentMessage/delta', params: { threadId: thread, itemId: `reply-${turn}`, delta: 'Hello ' } });
      send({ method: 'item/agentMessage/delta', params: { threadId: thread, itemId: `reply-${turn}`, delta: 'workspace' } });
      send({ method: 'item/completed', params: { threadId: thread, item: { type: 'agentMessage', id: `reply-${turn}`, text: `Hello workspace ${turn}` } } });
      send({ method: 'turn/completed', params: { threadId: thread, turn: { id: `turn-${turn}`, status: 'completed' } } });
    }, 10);
    return;
  }
  if (msg.method === 'turn/interrupt') {
    send({ id: msg.id, result: {} });
    return send({ method: 'turn/completed', params: { threadId: thread, turn: { id: msg.params.turnId, status: 'interrupted' } } });
  }
  if (msg.method === 'fail') return send({ id: msg.id, error: { code: -1, message: 'Expected fixture failure' } });
  if (msg.method === 'approval') {
    send({ id: 1000, method: 'item/commandExecution/requestApproval', params: {} });
    return;
  }
  if (msg.id === 1000) return send({ id: 3, result: { decision: msg.result.decision } });
  if (msg.method === 'exit') return process.exit(0);
  send({ id: msg.id, error: { code: -32601, message: 'Unknown fixture method' } });
});
