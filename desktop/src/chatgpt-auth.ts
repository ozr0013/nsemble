import { createHash, createPublicKey, randomBytes, randomUUID, type JsonWebKey } from "node:crypto";
import http from "node:http";
import jwt from "jsonwebtoken";

const ISSUER = "https://auth.openai.com";
const RESOURCE = "https://api.openai.com/v1";
const TOKEN_URL = `${ISSUER}/api/accounts/oauth/token`;
const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";

type Account = {
  clientId: string;
  subject: string;
  email: string;
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt?: number;
  scopes: string[];
};

type Saved = {
  hostId: string;
  active?: string;
  accounts: Account[];
  welcomed: string[];
};

export type AuthStatus = {
  connected: boolean;
  pending: boolean;
  activeId?: string;
  email?: string;
  accounts: {
    id: string;
    email: string;
    connected: boolean;
  }[];
  needsWelcome: boolean;
  error?: string;
};

type Dependencies = {
  read: () => Saved | null;
  write: (saved: Saved) => void;
  openBrowser: (url: string) => Promise<void>;
  changed: (status: AuthStatus) => void;
  fetch?: typeof fetch;
};

type Attempt = {
  server: http.Server;
  timer: NodeJS.Timeout;
  state: string;
  nonce: string;
  verifier: string;
  redirect: string;
  account?: Account;
  consumed: boolean;
};

type SigningKey = JsonWebKey & {
  kid: string;
  alg?: string;
  use?: string;
};

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in: number;
  scope?: string;
  token_type: string;
};

export async function verifyIdentity(
  token: string,
  clientId: string,
  nonce: string | undefined,
  request: typeof fetch = fetch,
) {
  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || decoded.header.alg !== "RS256" || !decoded.header.kid) {
    throw new Error("Invalid OpenAI identity token.");
  }
  const res = await request(`${ISSUER}/.well-known/jwks.json`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    throw new Error("Could not verify OpenAI's signing keys. Try signing in again.");
  }
  const { keys } = await res.json() as { keys: SigningKey[] };
  const key = keys.find((signingKey) =>
    signingKey.kid === decoded.header.kid &&
    (!signingKey.alg || signingKey.alg === "RS256") &&
    (!signingKey.use || signingKey.use === "sig")
  );
  if (!key) {
    throw new Error("OpenAI identity signing key not found.");
  }
  const claims = jwt.verify(token, createPublicKey({ key, format: "jwk" }), {
    algorithms: ["RS256"],
    issuer: ISSUER,
    audience: clientId,
    clockTolerance: 5,
  }) as jwt.JwtPayload;
  if (
    typeof claims.sub !== "string" ||
    !claims.sub ||
    typeof claims.exp !== "number" ||
    typeof claims.iat !== "number" ||
    claims.iat > Date.now() / 1_000 + 5 ||
    (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== clientId) ||
    (nonce !== undefined && claims.nonce !== nonce)
  ) {
    throw new Error("OpenAI identity validation failed.");
  }
  return claims;
}

export class ChatGPTAuth {
  private saved: Saved;
  private attempt?: Attempt;
  private error?: string;
  private refresh?: Promise<Account>;
  private generation = 0;
  private request: typeof fetch;

  constructor(private deps: Dependencies) {
    this.saved = deps.read() ?? { hostId: `urn:uuid:${randomUUID()}`, accounts: [], welcomed: [] };
    this.request = deps.fetch ?? fetch;
  }

  private current() {
    return this.saved.accounts.find((account) => account.clientId === this.saved.active);
  }

  status(): AuthStatus {
    const account = this.current();
    return {
      connected: Boolean(account?.accessToken && account?.refreshToken),
      pending: Boolean(this.attempt),
      activeId: account?.clientId,
      email: account?.email,
      accounts: this.saved.accounts.map((account) => ({
        id: account.clientId,
        email: account.email,
        connected: Boolean(account.refreshToken),
      })),
      needsWelcome: Boolean(account?.accessToken && !this.saved.welcomed.includes(account.clientId)),
      error: this.error,
    };
  }

  private publish() {
    this.deps.changed(this.status());
  }

  private save() {
    this.deps.write(this.saved);
  }

  acknowledge() {
    if (this.saved.active && !this.saved.welcomed.includes(this.saved.active)) {
      this.saved.welcomed.push(this.saved.active);
    }
    this.save();
    this.publish();
  }

  cancel() {
    this.generation++;
    if (this.attempt) {
      clearTimeout(this.attempt.timer);
      this.attempt.server.close();
      this.attempt = undefined;
    }
    this.publish();
  }

  async select(id: string) {
    this.cancel();
    const account = this.saved.accounts.find((account) => account.clientId === id);
    if (!account) {
      throw new Error("ChatGPT account not found.");
    }
    if (!account.refreshToken) {
      return this.login(id);
    }
    this.saved.active = id;
    this.error = undefined;
    this.save();
    this.publish();
  }

  async login(id?: string) {
    this.cancel();
    this.error = undefined;
    const account = id ? this.saved.accounts.find((account) => account.clientId === id) : undefined;
    if (id && !account) {
      throw new Error("ChatGPT account not found.");
    }
    this.save();
    const state = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const verifier = randomBytes(64).toString("base64url");
    const server = http.createServer((req, res) => {
      void this.callback(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Could not start sign-in callback.");
    }
    const redirect = `http://127.0.0.1:${address.port}/auth/callback`;
    const timer = setTimeout(() => {
      this.cancel();
      this.error = "Sign-in timed out. Please try again.";
      this.publish();
    }, 5 * 60_000);
    this.attempt = { server, timer, state, nonce, verifier, redirect, account, consumed: false };
    const url = new URL(`${ISSUER}/api/accounts/authorize`);
    const params: Record<string, string> = {
      client_id: account?.clientId ?? "dynamic_agent_client",
      ext_agent_host_id: this.saved.hostId,
      response_type: "code",
      redirect_uri: redirect,
      scope: SCOPES,
      resource: RESOURCE,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    };
    if (!account) {
      params.agent_name_hint = "Ensemble";
    }
    if (account?.idToken) {
      params.id_token_hint = account.idToken;
    }
    if (account?.email) {
      params.login_hint = account.email;
    }
    url.search = new URLSearchParams(params).toString();
    this.publish();
    try {
      await this.deps.openBrowser(url.toString());
    } catch {
      this.cancel();
      throw new Error("Could not open your browser. Try signing in again.");
    }
  }

  private async exchange(params: Record<string, string>): Promise<TokenResponse> {
    const res = await this.request(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...params, resource: RESOURCE }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`ChatGPT authorization failed (HTTP ${res.status}). Please reconnect your account.`);
    }
    return await res.json() as TokenResponse;
  }

  private async callback(req: http.IncomingMessage, res: http.ServerResponse) {
    const attempt = this.attempt;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.setHeader("referrer-policy", "no-referrer");
    if (req.method !== "GET" || url.pathname !== "/auth/callback") {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    if (!attempt || attempt.consumed || url.searchParams.get("state") !== attempt.state) {
      res.writeHead(400);
      res.end("Invalid or expired sign-in. Return to Ensemble and try again.");
      return;
    }
    attempt.consumed = true;
    // Cancellation invalidates an exchange even while its network requests are pending.
    const generation = this.generation;
    try {
      if (url.searchParams.has("error")) {
        throw new Error("ChatGPT sign-in was declined. You can try again when ready.");
      }
      const clientId = url.searchParams.get("client_id") ?? attempt.account?.clientId;
      const code = url.searchParams.get("code");
      if (
        !clientId ||
        clientId === "dynamic_agent_client" ||
        !code ||
        (attempt.account && clientId !== attempt.account.clientId)
      ) {
        throw new Error("ChatGPT registration was incomplete. Please try again.");
      }
      const token = await this.exchange({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: attempt.verifier,
        redirect_uri: attempt.redirect,
      });
      if (
        !token.id_token ||
        !token.access_token ||
        !token.refresh_token ||
        token.token_type?.toLowerCase() !== "bearer" ||
        !(token.expires_in > 0)
      ) {
        throw new Error("ChatGPT did not return the required plan credentials. Please reconnect.");
      }
      const identity = await verifyIdentity(token.id_token, clientId, attempt.nonce, this.request);
      if (attempt.account && identity.sub !== attempt.account.subject) {
        throw new Error("The signed-in ChatGPT account did not match the selected account.");
      }
      const scopes = (token.scope ?? "").split(/\s+/);
      if (!scopes.includes("chatgpt.tokens.use.direct")) {
        throw new Error("ChatGPT plan access was not granted. Reconnect and allow plan usage.");
      }
      if (generation !== this.generation) {
        throw new Error("This sign-in was cancelled.");
      }
      const account: Account = {
        clientId,
        subject: identity.sub!,
        email: typeof identity.email === "string" ? identity.email : "ChatGPT account",
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        idToken: token.id_token,
        expiresAt: Date.now() + token.expires_in * 1_000,
        scopes,
      };
      const previous = structuredClone(this.saved);
      const existingIndex = this.saved.accounts.findIndex((account) => account.clientId === clientId);
      if (existingIndex >= 0 && this.saved.accounts[existingIndex].subject !== account.subject) {
        throw new Error("ChatGPT account identity changed unexpectedly.");
      }
      if (existingIndex >= 0) {
        this.saved.accounts[existingIndex] = account;
      } else {
        this.saved.accounts.push(account);
      }
      this.saved.active = clientId;
      try {
        this.save();
      } catch (error) {
        this.saved = previous;
        throw error;
      }
      res.end("Connected to Ensemble. You can close this window and return to the app.");
    } catch (error) {
      if (generation === this.generation) {
        this.error = (error as Error).message;
      }
      res.writeHead(400);
      res.end("Sign-in could not complete. Return to Ensemble for details.");
    } finally {
      if (this.attempt === attempt) {
        clearTimeout(attempt.timer);
        attempt.server.close();
        this.attempt = undefined;
        this.publish();
      }
    }
  }

  async credentials(): Promise<{ id: string; token: string }> {
    const account = this.current();
    if (!account?.accessToken || !account.refreshToken) {
      throw new Error("Continue with ChatGPT to connect Codex first.");
    }
    if ((account.expiresAt ?? 0) <= Date.now() + 60_000) {
      if (!this.refresh) {
        this.refresh = this.renew(account).finally(() => {
          this.refresh = undefined;
        });
      }
      await this.refresh;
    }
    if (account !== this.current() || !account.accessToken) {
      throw new Error("ChatGPT account changed. Please try again.");
    }
    return { id: account.clientId, token: account.accessToken };
  }

  private async renew(account: Account) {
    const refreshToken = account.refreshToken!;
    const token = await this.exchange({
      grant_type: "refresh_token",
      client_id: account.clientId,
      refresh_token: refreshToken,
    });
    if (account.refreshToken !== refreshToken) {
      throw new Error("ChatGPT session changed during renewal.");
    }
    if (!token.access_token || !(token.expires_in > 0) || token.token_type?.toLowerCase() !== "bearer") {
      throw new Error("Reconnect your ChatGPT account.");
    }
    if (token.scope && !token.scope.split(/\s+/).includes("chatgpt.tokens.use.direct")) {
      throw new Error("ChatGPT plan permission was removed. Please reconnect.");
    }
    if (token.id_token) {
      const identity = await verifyIdentity(token.id_token, account.clientId, undefined, this.request);
      if (identity.sub !== account.subject) {
        throw new Error("ChatGPT identity changed during renewal.");
      }
      account.idToken = token.id_token;
    }
    // Identity verification also awaits the network; logout may have cleared the token.
    if (account.refreshToken !== refreshToken) {
      throw new Error("ChatGPT session changed during renewal.");
    }
    account.accessToken = token.access_token;
    account.refreshToken = token.refresh_token ?? account.refreshToken;
    account.expiresAt = Date.now() + token.expires_in * 1_000;
    this.save();
    return account;
  }

  async logout() {
    this.cancel();
    const account = this.current();
    this.error = undefined;
    if (!account) {
      return;
    }
    const token = account.refreshToken;
    // Stop local access immediately, including an in-flight refresh.
    delete account.accessToken;
    delete account.refreshToken;
    delete account.idToken;
    delete account.expiresAt;
    this.save();
    this.publish();
    if (token) {
      try {
        const discovery = await this.request(`${ISSUER}/.well-known/openid-configuration`, {
          signal: AbortSignal.timeout(10_000),
        });
        const { revocation_endpoint: endpoint } = await discovery.json() as {
          revocation_endpoint?: string;
        };
        if (!discovery.ok || !endpoint || new URL(endpoint).origin !== ISSUER) {
          throw new Error("No revocation endpoint");
        }
        const res = await this.request(endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token, token_type_hint: "refresh_token", client_id: account.clientId }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          throw new Error("Revocation failed");
        }
      } catch {
        this.error = "Signed out locally. Remote disconnection could not be confirmed; you can disconnect Ensemble in ChatGPT settings.";
      }
    }
    this.publish();
  }
}
