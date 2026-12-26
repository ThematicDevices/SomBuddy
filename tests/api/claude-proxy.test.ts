// @vitest-environment node
//
// Auth tests for the AI proxy. The assertion that matters in every rejection
// case is not the status code, it is that Anthropic was never called.
//
// This file needs one config change to run: vitest.config.ts includes only
// src/**, so add 'api/**/*.test.ts' to test.include. The logic below was run
// locally against the patched handler with the same stubs (14 cases, all
// passing) before the patch was handed over, but it has not run inside the
// repo's own Vitest yet, because that needs the repo checked out.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const users: Record<string, { id: string; email: string }> = {
  'good-token': { id: 'u1', email: 'richard@example.com' },
  stranger: { id: 'u2', email: 'stranger@example.com' },
};

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getUser: async (token: string) =>
        users[token]
          ? { data: { user: users[token] }, error: null }
          : { data: { user: null }, error: { message: 'invalid' } },
    },
  }),
}));

let anthropicCalls = 0;

function mockRes() {
  const res: Record<string, unknown> & {
    headers: Record<string, string>;
    code: number | null;
    body: unknown;
  } = { headers: {}, code: null, body: null };
  res.setHeader = (k: string, v: string) => { res.headers[k] = v; };
  res.status = (c: number) => { res.code = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  res.end = () => res;
  return res;
}

async function call(overrides: Record<string, unknown> = {}) {
  const { default: handler } = await import('../../api/claude-proxy');
  const res = mockRes();
  const req = {
    method: 'POST',
    headers: {},
    body: { action: 'enrich-wine', wineInfo: { producer: 'X' } },
    ...overrides,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await handler(req as any, res as any);
  return res;
}

describe('claude-proxy authentication', () => {
  beforeEach(() => {
    anthropicCalls = 0;
    vi.stubGlobal('fetch', async () => {
      anthropicCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          content: [{ type: 'text', text: '{"producer":"X"}' }],
          usage: { input_tokens: 10, output_tokens: 5 },
          stop_reason: 'end_turn',
        }),
        text: async () => '',
      };
    });
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-test-value';
    process.env.CLAUDE_API_KEY = 'test-key';
    process.env.ALLOWED_ORIGINS = 'https://wine.example.com';
    delete process.env.ALLOWED_USER_EMAILS;
    delete process.env.AI_RATE_LIMIT_PER_HOUR;
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it('rejects a request with no token and spends nothing', async () => {
    const res = await call();
    expect(res.code).toBe(401);
    expect(anthropicCalls).toBe(0);
  });

  it('rejects a garbage token', async () => {
    const res = await call({ headers: { authorization: 'Bearer nope' } });
    expect(res.code).toBe(401);
    expect(anthropicCalls).toBe(0);
  });

  it('rejects non-bearer auth', async () => {
    const res = await call({ headers: { authorization: 'Basic abc' } });
    expect(res.code).toBe(401);
    expect(anthropicCalls).toBe(0);
  });

  it('serves a signed-in user', async () => {
    const res = await call({ headers: { authorization: 'Bearer good-token' } });
    expect(res.code).toBe(200);
    expect(anthropicCalls).toBe(1);
  });

  it('answers preflight without auth and allows the Authorization header', async () => {
    const res = await call({ method: 'OPTIONS', headers: { origin: 'https://wine.example.com' } });
    expect(res.code).toBe(200);
    expect(res.headers['Access-Control-Allow-Headers']).toContain('Authorization');
  });

  it('does not reflect a stranger vercel.app origin or a localhost spoof', async () => {
    for (const origin of ['https://evil.vercel.app', 'https://localhost.evil.com']) {
      const res = await call({ method: 'OPTIONS', headers: { origin } });
      expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
    }
  });

  it('blocks a signed-in stranger when the allowlist is set', async () => {
    process.env.ALLOWED_USER_EMAILS = 'richard@example.com';
    const res = await call({ headers: { authorization: 'Bearer stranger' } });
    expect(res.code).toBe(403);
    expect(anthropicCalls).toBe(0);
  });

  it('fails closed when Supabase config is missing', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.VITE_SUPABASE_URL;
    const res = await call({ headers: { authorization: 'Bearer good-token' } });
    expect(res.code).toBe(500);
    expect(anthropicCalls).toBe(0);
  });

  it('rejects an oversized collection before paying for it', async () => {
    const res = await call({
      headers: { authorization: 'Bearer good-token' },
      body: { action: 'sommelier-chat', userQuery: 'hi', wines: Array(2001).fill({}) },
    });
    expect(res.code).toBe(413);
    expect(anthropicCalls).toBe(0);
  });
});
