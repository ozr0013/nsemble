const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { ChatGPTAuth, verifyIdentity } = require('../dist/chatgpt-auth.js');

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig', alg: 'RS256' };
const scopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const sign = (nonce, overrides = {}) => jwt.sign({ sub: 'person-1', email: 'person@example.test', nonce, ...overrides }, privateKey, {
  algorithm: 'RS256', keyid: 'test-key', audience: 'oaiapp_test', issuer: 'https://auth.openai.com', expiresIn: '1h',
});

function fixture(options = {}) {
  let saved = options.saved ?? null;
  let authURL;
  const requests = [];
  const events = [];
  const request = async (url, init) => {
    requests.push([String(url), init]);
    if (String(url).endsWith('jwks.json')) return Response.json({ keys: [jwk] });
    if (String(url).endsWith('openid-configuration')) return Response.json({ revocation_endpoint: 'https://auth.openai.com/revoke' });
    if (String(url).endsWith('/revoke')) return new Response('', { status: 200 });
    const params = new URLSearchParams(init.body);
    if (options.token) return options.token(params, authURL);
    return Response.json({ access_token: 'test-access-token', refresh_token: 'test-refresh-token', token_type: 'Bearer', expires_in: 3600,
      scope: scopes, id_token: sign(authURL.searchParams.get('nonce'), options.claims) });
  };
  const auth = new ChatGPTAuth({ read: () => saved, write: (s) => { saved = structuredClone(s); },
    openBrowser: async (url) => { authURL = new URL(url); }, changed: (s) => events.push(s), fetch: request });
  const callback = (params = {}) => {
    const url = new URL(authURL.searchParams.get('redirect_uri'));
    url.search = new URLSearchParams({ code: 'one-use-code', state: authURL.searchParams.get('state'), client_id: 'oaiapp_test', ...params });
    return fetch(url);
  };
  return { auth, callback, requests, events, get saved() { return saved; }, get url() { return authURL; } };
}

test('browser sign-in uses PKCE, verifies identity, grants plan access, and hides tokens from UI', async (t) => {
  const f = fixture(); t.after(() => f.auth.cancel());
  await f.auth.login();
  assert.equal(f.url.origin, 'https://auth.openai.com');
  assert.equal(f.url.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(f.url.searchParams.get('agent_name_hint'), 'Ensemble');
  assert.equal(f.url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(f.url.searchParams.get('ext_agent_host_id'), /^urn:uuid:/);
  assert.equal(new URL(f.url.searchParams.get('redirect_uri')).hostname, '127.0.0.1');
  assert.equal((await f.callback({ state: 'wrong-state' })).status, 400);
  assert.equal(f.auth.status().pending, true);
  assert.equal((await f.callback()).status, 200);
  assert.equal(f.auth.status().connected, true);
  assert.equal(f.auth.status().needsWelcome, true);
  assert.equal(f.saved.accounts[0].subject, 'person-1');
  assert.equal(JSON.stringify(f.auth.status()).includes('test-access-token'), false);
  const tokenRequest = f.requests.find(([url]) => url.endsWith('/oauth/token'));
  const params = new URLSearchParams(tokenRequest[1].body);
  assert.equal(params.get('client_id'), 'oaiapp_test');
  assert.equal(params.get('redirect_uri'), f.url.searchParams.get('redirect_uri'));
  assert.ok(params.get('code_verifier'));
  f.auth.acknowledge(); assert.equal(f.auth.status().needsWelcome, false);
});

test('rejects mismatched nonce and leaves credentials disconnected', async (t) => {
  const f = fixture({ claims: { nonce: 'attacker' } }); t.after(() => f.auth.cancel());
  await f.auth.login(); assert.equal((await f.callback()).status, 400);
  assert.equal(f.auth.status().connected, false);
  assert.equal(f.saved.accounts.length, 0);
});

test('rejects identity-only consent without plan permission', async (t) => {
  const f = fixture({ token: (_params, url) => Response.json({ access_token: 'access', refresh_token: 'refresh', token_type: 'Bearer', expires_in: 3600,
    scope: 'openid email profile', id_token: sign(url.searchParams.get('nonce')) }) });
  t.after(() => f.auth.cancel()); await f.auth.login();
  assert.equal((await f.callback()).status, 400); assert.equal(f.auth.status().connected, false);
  assert.match(f.auth.status().error, /plan access was not granted/i);
});

test('rejects invalid signatures, audience, issuer, and expired identities', async () => {
  const request = async () => Response.json({ keys: [jwk] });
  await assert.rejects(verifyIdentity(sign('n'), 'wrong-client', 'n', request));
  await assert.rejects(verifyIdentity(sign('n'), 'oaiapp_test', 'wrong-nonce', request));
  const wrongIssuer = jwt.sign({ sub: 'x', nonce: 'n' }, privateKey, { algorithm: 'RS256', keyid: 'test-key', audience: 'oaiapp_test', issuer: 'https://evil.test', expiresIn: '1h' });
  await assert.rejects(verifyIdentity(wrongIssuer, 'oaiapp_test', 'n', request));
  const expired = jwt.sign({ sub: 'x', nonce: 'n' }, privateKey, { algorithm: 'RS256', keyid: 'test-key', audience: 'oaiapp_test', issuer: 'https://auth.openai.com', expiresIn: -60 });
  await assert.rejects(verifyIdentity(expired, 'oaiapp_test', 'n', request));
  const parts = sign('n').split('.'); parts[2] = Buffer.alloc(256).toString('base64url');
  await assert.rejects(verifyIdentity(parts.join('.'), 'oaiapp_test', 'n', request));
});

test('reauthorizes the issued registration, retains host ID, and rejects a different client', async (t) => {
  const f = fixture(); t.after(() => f.auth.cancel()); await f.auth.login(); await f.callback();
  const host = f.saved.hostId;
  await f.auth.login('oaiapp_test');
  assert.equal(f.url.searchParams.get('client_id'), 'oaiapp_test');
  assert.equal(f.url.searchParams.get('agent_name_hint'), null);
  assert.ok(f.url.searchParams.get('id_token_hint'));
  assert.equal(f.url.searchParams.get('ext_agent_host_id'), host);
  assert.equal((await f.callback({ client_id: 'oaiapp_other' })).status, 400);
  assert.equal(f.saved.accounts.length, 1);
});

test('refreshes once for concurrent callers and revokes on sign-out while retaining registration', async () => {
  const saved = { hostId: 'urn:uuid:host', active: 'oaiapp_test', welcomed: [], accounts: [{ clientId: 'oaiapp_test', subject: 'person-1', email: 'person@example.test',
    accessToken: 'expired', refreshToken: 'renewable', expiresAt: 0, scopes: scopes.split(' ') }] };
  const f = fixture({ saved, token: (params) => {
    assert.equal(params.get('grant_type'), 'refresh_token'); assert.equal(params.get('client_id'), 'oaiapp_test');
    return Response.json({ access_token: 'new-access', refresh_token: 'new-refresh', token_type: 'Bearer', expires_in: 3600 });
  } });
  const credentials = await Promise.all([f.auth.credentials(), f.auth.credentials()]);
  assert.equal(credentials[0].token, 'new-access'); assert.equal(credentials[1].token, 'new-access');
  assert.equal(f.requests.filter(([url]) => url.endsWith('/oauth/token')).length, 1);
  await f.auth.logout(); assert.equal(f.auth.status().connected, false);
  assert.equal(f.saved.accounts[0].clientId, 'oaiapp_test'); assert.equal(f.saved.accounts[0].refreshToken, undefined);
  const revoke = f.requests.find(([url]) => url.endsWith('/revoke'));
  assert.equal(new URLSearchParams(revoke[1].body).get('token'), 'new-refresh');
});

test('cancellation prevents an in-flight exchange from connecting an account', async () => {
  let finish;
  const f = fixture({ token: (_params, url) => new Promise((resolve) => { finish = () => resolve(Response.json({ access_token: 'a', refresh_token: 'r', token_type: 'Bearer', expires_in: 3600, scope: scopes, id_token: sign(url.searchParams.get('nonce')) })); }) });
  await f.auth.login(); const callback = f.callback();
  while (!finish) await new Promise((resolve) => setImmediate(resolve));
  f.auth.cancel(); finish();
  assert.equal((await callback).status, 400); assert.equal(f.auth.status().connected, false);
});
