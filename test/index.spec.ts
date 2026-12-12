import { SELF, env } from 'cloudflare:test';
import { beforeEach, describe, it, expect, vi, afterEach } from 'vitest';

const testEnv = env as unknown as {
  GITHUB_OAUTH_ID: string;
  GITHUB_OAUTH_SECRET: string;
  GITHUB_REPO_PRIVATE: string;
};

beforeEach(() => {
  testEnv.GITHUB_OAUTH_ID = 'test-client-id';
  testEnv.GITHUB_OAUTH_SECRET = 'test-client-secret';
  testEnv.GITHUB_REPO_PRIVATE = '1';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /', () => {
  it('returns a worker health message', async () => {
    const response = await SELF.fetch('https://example.com');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ORVIKIT OAuth Worker is running.');
  });
});

describe('GET /auth', () => {
  it('redirects to GitHub and stores a one-time state cookie', async () => {
    const response = await SELF.fetch('https://example.com/auth?provider=github');
    expect(response.status).toBe(302);

    const location = response.headers.get('Location');
    expect(location).toBeTruthy();
    const authorizeUrl = new URL(location!);
    expect(authorizeUrl.origin).toBe('https://github.com');
    expect(authorizeUrl.pathname).toBe('/login/oauth/authorize');
    expect(authorizeUrl.searchParams.get('client_id')).toBe('test-client-id');
    expect(authorizeUrl.searchParams.get('redirect_uri')).toBe('https://example.com/callback');
    expect(authorizeUrl.searchParams.get('scope')).toBe('repo,user');

    const state = authorizeUrl.searchParams.get('state');
    expect(state).toMatch(/^[a-f0-9]{32}$/);
    expect(response.headers.get('Set-Cookie')).toContain(`oauth_state=${state}`);
    expect(response.headers.get('Set-Cookie')).toContain('HttpOnly');
  });

  it('rejects an unsupported provider', async () => {
    const response = await SELF.fetch('https://example.com/auth?provider=other');
    expect(response.status).toBe(400);
  });
});

describe('GET /callback', () => {
  it('exchanges the code and returns the Decap messaging page for a matching state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ access_token: 'some-access-token' }), {
        headers: { 'Content-Type': 'application/json' },
      }))
    );

    const authResponse = await SELF.fetch('https://example.com/auth?provider=github');
    const location = new URL(authResponse.headers.get('Location')!);
    const state = location.searchParams.get('state')!;
    const cookie = authResponse.headers.get('Set-Cookie')!.split(';')[0];

    const response = await SELF.fetch(
      `https://example.com/callback?code=some-authorization-code&state=${state}`,
      { headers: { Cookie: cookie } }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    const responseBody = await response.text();
    expect(responseBody).toContain('window.opener.postMessage(\'authorizing:github\', \'*\')');
    expect(responseBody).toContain('some-access-token');
  });

  it('rejects a callback without a matching state cookie', async () => {
    const response = await SELF.fetch(
      'https://example.com/callback?code=some-authorization-code&state=0123456789abcdef0123456789abcdef'
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Invalid OAuth state');
  });
});
