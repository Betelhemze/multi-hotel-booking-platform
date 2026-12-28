import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { allow, createAuthenticationMiddleware } from './authentication.js';

const testSecret = 'unit-test-auth-secret';

function responseSpy(onJson = () => {}) {
  return {
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      onJson();
      return this;
    }
  };
}

async function invoke(middleware, authorization, query = async () => ({ rows: [] })) {
  const req = { get: (name) => name === 'authorization' ? authorization : undefined };
  let resolveRun;
  const finished = new Promise((resolve) => { resolveRun = resolve; });
  const res = responseSpy(() => resolveRun());
  let nextCalled = false;
  let nextError;
  middleware(req, res, (error) => {
    nextCalled = true;
    nextError = error;
    resolveRun();
  });
  if (res.statusCode !== null) resolveRun();
  await finished;
  return { req, res, nextCalled, nextError };
}

test('authenticates a valid JWT using the current active database role', async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = testSecret;
  try {
    const token = jwt.sign({ sub: '42', role: 'CUSTOMER', name: 'stale claim' }, testSecret);
    const result = await invoke(
      createAuthenticationMiddleware({
        query: async (sql, params) => {
          assert.match(sql, /FROM users WHERE id=\$1/);
          assert.deepEqual(params, ['42']);
          return { rows: [{ name: 'Ada', role: 'ADMIN', is_active: true }] };
        }
      }),
      `Bearer ${token}`
    );
    assert.equal(result.nextCalled, true);
    assert.equal(result.nextError, undefined);
    assert.equal(result.req.user.name, 'Ada');
    assert.equal(result.req.user.role, 'ADMIN');
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('rejects missing, malformed, invalid, and expired bearer tokens', async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = testSecret;
  const query = async () => {
    throw new Error('Database lookup must not run for invalid tokens');
  };
  try {
    const invalidToken = jwt.sign({ sub: '42' }, 'different-secret');
    const expiredToken = jwt.sign({ sub: '42' }, testSecret, { expiresIn: -1 });
    for (const authorization of [
      undefined,
      'Basic token',
      'Bearer',
      'Bearer token extra',
      `Bearer ${invalidToken}`,
      `Bearer ${expiredToken}`
    ]) {
      const result = await invoke(createAuthenticationMiddleware({ query }), authorization);
      assert.equal(result.res.statusCode, 401);
      assert.equal(result.nextCalled, false);
    }
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('rejects missing and inactive database accounts after token validation', async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = testSecret;
  try {
    const token = jwt.sign({ sub: '42' }, testSecret);
    const missing = await invoke(createAuthenticationMiddleware({ query: async () => ({ rows: [] }) }), `Bearer ${token}`);
    assert.equal(missing.res.statusCode, 401);
    assert.equal(missing.res.body.error, 'Account no longer exists');

    const inactive = await invoke(
      createAuthenticationMiddleware({ query: async () => ({ rows: [{ name: 'Ada', role: 'CUSTOMER', is_active: false }] }) }),
      `Bearer ${token}`
    );
    assert.equal(inactive.res.statusCode, 401);
    assert.equal(inactive.res.body.error, 'This account has been deactivated');
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('authorization permits allowed roles and rejects guests or missing users', () => {
  const middleware = allow('ADMIN', 'HOTEL_MANAGER');
  for (const role of ['ADMIN', 'HOTEL_MANAGER']) {
    let nextCalled = false;
    middleware({ user: { role } }, responseSpy(), () => { nextCalled = true; });
    assert.equal(nextCalled, true);
  }
  for (const user of [{ role: 'CUSTOMER' }, undefined]) {
    const res = responseSpy();
    middleware({ user }, res, () => assert.fail('Denied users must not continue'));
    assert.equal(res.statusCode, 403);
  }
});
