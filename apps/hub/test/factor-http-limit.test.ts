// Маршрут B (auth-factor-http.ts): исчерпание бюджета выдачи входов после верного пароля - 429 account_limited
// с Retry-After; неверный пароль - прежний 401 и счёт адреса. Сам бюджет - SQL, его проверяет
// packages/db/test/auth-factor-http.pgtest.ts; контроллер здесь подставной.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factorHttp } from '../src/lib/auth-factor-http.ts';
import { LoginGuard } from '../src/lib/login-guard.ts';
import { CSRF_COOKIE, CSRF_HEADER } from '../src/lib/csrf-names.ts';
import { failureText } from '../src/lib/factor-client.ts';

const origin = 'https://hub.example', csrf = 'c'.repeat(43);

function setup(result: unknown) {
  const guard = new LoginGuard();
  const handle = factorHttp({ enabled: true, origin, secret: 'Synthetic cookie secret, at least 32 chars!!', guard,
    control: { async password() { return result; } } as never, session: async () => null });
  const post = (ip = '192.0.2.50') => handle(new Request(origin + '/api/account/security/password', {
    method: 'POST', headers: { origin, 'content-type': 'application/json', cookie: `${CSRF_COOKIE}=${csrf}`, [CSRF_HEADER]: csrf, 'x-real-ip': ip },
    body: JSON.stringify({ email: 'a@example.test', password: 'p' }),
  }), 'password');
  return { post, guard };
}

test('бюджет исчерпан после верного пароля: 429 account_limited с Retry-After, куки нет, бан адреса не растёт', async () => {
  const { post, guard } = setup({ kind: 'limited', retryAfterS: 600 });
  for (let i = 0; i < 6; i++) {
    const res = await post();
    assert.equal(res.status, 429);
    assert.deepEqual(await res.json(), { code: 'account_limited', retryAfter: 600 });
    assert.equal(res.headers.get('retry-after'), '600');
    assert.equal(res.headers.get('set-cookie'), null);
  }
  assert.equal(guard.check('192.0.2.50').banned, false);
});

test('неверный пароль - прежний 401 и счёт неудач адреса (бан после пяти)', async () => {
  const { post, guard } = setup(null);
  for (let i = 0; i < 5; i++) assert.equal((await post()).status, 401);
  assert.equal(guard.check('192.0.2.50').banned, true);
  const banned = await post();
  assert.equal(banned.status, 429);
  assert.equal(((await banned.json()) as { code: string }).code, 'source_limited');
});

test('текст на экране: минуты округляются вверх; бан адреса и прочие 429 - прежний общий текст', () => {
  const text = (n: number) => `Слишком много неудачных попыток входа. Попробуйте через ${n} мин.`;
  assert.equal(failureText({ status: 429, code: 'account_limited', retryAfter: 840 }), text(14));
  assert.equal(failureText({ status: 429, code: 'account_limited', retryAfter: 841 }), text(15));
  assert.equal(failureText({ status: 429, code: 'account_limited', retryAfter: 1 }), text(1));
  assert.equal(failureText({ status: 429, code: 'source_limited' }), 'Слишком много попыток. Повторите позже.');
  assert.equal(failureText({ status: 401 }), 'Неверная почта или пароль');
});
