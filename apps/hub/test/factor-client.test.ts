// Клиентская логика входа через B: шаги, одинаковый отказ, лимит, сеть, CSRF в заголовке.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t } from '../src/i18n/index.ts';
import { ru } from '../src/i18n/ru.ts';
import { browserFactorCall, completeTotp, csrfFromCookie, failureText, loadPending, otpauthUri, submitBackup,
  submitEnrolToken, submitPassword, submitTotp, panelFailureText, type FactorCall, type FactorReply } from '../src/lib/factor-client.ts';

const script = (...replies: FactorReply[]): { call: FactorCall; calls: [string, Record<string, string>][] } => {
  const calls: [string, Record<string, string>][] = [];
  return { calls, call: async (action, body) => { calls.push([action, body]); return replies.shift() ?? { status: 503 }; } };
};

test('пароль: totp_required - второй шаг, ok - вход (тому, кому фактор не нужен), всё прочее - ошибка', async () => {
  assert.deepEqual(await submitPassword(script({ status: 200, code: 'totp_required' }).call, 'a@b.c', 'x'), { kind: 'totp' });
  assert.deepEqual(await submitPassword(script({ status: 200, code: 'ok' }).call, 'a@b.c', 'x'), { kind: 'done' });
  const s = script({ status: 200, code: 'ok' });
  await submitPassword(s.call, 'a@b.c', 'pw');
  assert.deepEqual(s.calls, [['password', { email: 'a@b.c', password: 'pw' }]], 'один вызов B, второй ветки кода нет');
});

test('неверный пароль и неизвестная почта выглядят одинаково: тот же статус 401 даёт тот же текст', async () => {
  const wrong = await submitPassword(script({ status: 401, code: 'invalid' }).call, 'known@b.c', 'x');
  const unknown = await submitPassword(script({ status: 401, code: 'invalid' }).call, 'nobody@b.c', 'x');
  assert.deepEqual(wrong, unknown);
  assert.deepEqual(wrong, { kind: 'error', message: t.auth.errorInvalid });
  // Даже неожиданный code в теле не меняет текст: причина наружу не попадает.
  assert.equal(failureText({ status: 401, code: 'user_not_found' }), t.auth.errorInvalid);
});

test('лимит, недоступность и сеть - свои тексты; код 200 с чужим code - отказ', async () => {
  assert.equal(failureText({ status: 429 }), t.auth.errorLimited);
  assert.equal(failureText({ status: 503 }), t.auth.errorUnavailable);
  assert.equal(failureText({ status: 0 }), t.auth.errorNetwork);
  assert.equal((await submitPassword(script({ status: 200, code: 'weird' }).call, 'a', 'b')).kind, 'error');
});

test('TOTP: пробелы в коде убираются; отказ - текст про код, а не про пароль', async () => {
  const s = script({ status: 200, code: 'ok' });
  assert.deepEqual(await submitTotp(s.call, '123 456'), { kind: 'done' });
  assert.deepEqual(s.calls, [['totp', { code: '123456' }]]);
  assert.deepEqual(await submitTotp(script({ status: 401 }).call, '000000'), { kind: 'error', message: t.auth.totpExpired });
});

test('восстановление: backup-start, затем recover; сбой первого не доходит до второго', async () => {
  const s = script({ status: 200, code: 'ok' }, { status: 200, code: 'ok' });
  assert.deepEqual(await submitBackup(s.call, 'a@b.c', ' ABCD-1234 '), { ok: true });
  assert.deepEqual(s.calls.map(c => c[0]), ['backup-start', 'recover']);
  assert.equal(s.calls[1]![1].code, 'ABCD-1234');
  const failed = script({ status: 429 });
  assert.deepEqual(await submitBackup(failed.call, 'a@b.c', 'x'), { ok: false, message: t.auth.errorLimited });
  assert.equal(failed.calls.length, 1);
  assert.deepEqual(await submitBackup(script({ status: 200, code: 'ok' }, { status: 401 }).call, 'nobody@b.c', 'x'),
    { ok: false, message: t.auth.recoverFailed });
});

test('настройка TOTP: секрет, завершение с кодами; новый пароль только если передан', async () => {
  assert.equal(await loadPending(script({ status: 200, secret: 'ABC' }).call), 'ABC');
  assert.equal(await loadPending(script({ status: 401 }).call), null);
  const s = script({ status: 200, codes: ['a', 'b'] });
  assert.deepEqual(await completeTotp(s.call, '12 34 56'), { ok: true, codes: ['a', 'b'] });
  assert.deepEqual(s.calls, [['totp-complete', { code: '123456' }]]);
  const r = script({ status: 200, codes: [] });
  await completeTotp(r.call, '123456', 'новый пароль 123');
  assert.deepEqual(r.calls[0]![1], { code: '123456', newPassword: 'новый пароль 123' });
  assert.deepEqual(await completeTotp(script({ status: 401 }).call, '1'), { ok: false, message: t.totp.failed });
});

test('браузерный вызов: CSRF из куки в заголовок, сетевой сбой - status 0, не-JSON - только статус', async () => {
  assert.equal(csrfFromCookie('a=1; __Host-gf-csrf=tok%2Bx; b=2'), 'tok+x');
  assert.equal(csrfFromCookie('a=1'), '');
  let seen: RequestInit | undefined;
  const ok = browserFactorCall((async (_url: unknown, init: RequestInit) => { seen = init; return Response.json({ code: 'ok' }); }) as unknown as typeof fetch, () => '__Host-gf-csrf=T');
  assert.deepEqual(await ok('password', { a: 'b' }), { code: 'ok', status: 200 });
  assert.equal((seen!.headers as Record<string, string>)['x-gf-csrf'], 'T');
  assert.equal(seen!.body, '{"a":"b"}');
  assert.deepEqual(await browserFactorCall((async () => { throw new Error('offline'); }) as unknown as typeof fetch, () => '')('totp', {}), { status: 0 });
  assert.deepEqual(await browserFactorCall((async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch, () => '')('totp', {}), { status: 502 });
});

test('otpauth: значения кодируются, секрет и issuer на месте', () => {
  const uri = otpauthUri('o+wner@e2e.test', 'ABCDEFGH23456723ABCDEFGH234567AB');
  assert.equal(uri, 'otpauth://totp/Game%20Factory:o%2Bwner%40e2e.test?secret=ABCDEFGH23456723ABCDEFGH234567AB&issuer=Game%20Factory');
});

test('i18n: ни один текст не пуст; тексты не раскрывают причину отказа входа', () => {
  const walk = (o: object, path: string): void => {
    for (const [k, v] of Object.entries(o)) typeof v === 'string' ? assert.ok(v.trim(), `${path}.${k} пуст`) : walk(v as object, `${path}.${k}`);
  };
  walk(ru, 'ru');
  assert.doesNotMatch(t.auth.errorInvalid, /не найден|не существует|неизвестн/i);
});

test('токен оператора: уходит в теле (не в адресе), пробелы убираются; неверный, истёкший и погашенный - один текст', async () => {
  const s = script({ status: 200, code: 'ok', email: 'a@b.ru' });
  assert.deepEqual(await submitEnrolToken(s.call, ' abc def\n'), { ok: true, email: 'a@b.ru' });
  assert.deepEqual(s.calls, [['exchange', { token: 'abcdef' }]]);
  // Сервер на все причины отвечает одним 401 - клиент не придумывает различий, даже если в теле что-то есть.
  const wrong = await submitEnrolToken(script({ status: 401, code: 'invalid' }).call, 'x');
  const expired = await submitEnrolToken(script({ status: 401, code: 'expired' }).call, 'y');
  assert.deepEqual(wrong, expired);
  assert.deepEqual(wrong, { ok: false, message: t.auth.tokenFailed });
  assert.deepEqual(await submitEnrolToken(script({ status: 429 }).call, 'x'), { ok: false, message: t.auth.errorLimited });
  assert.equal((await submitEnrolToken(script({ status: 200, code: 'weird' }).call, 'x')).ok, false);
  assert.equal((await submitEnrolToken(script({ status: 200, code: 'ok' }).call, 'x')).ok, false, 'без почты в ответе - отказ');
});

test('панель /account: 401 (свежесть вышла) - "войдите заново", прочее - как везде', () => {
  assert.equal(panelFailureText({ status: 401 }), t.totp.freshExpired);
  assert.match(t.totp.freshExpired, /Войдите заново/);
  assert.equal(panelFailureText({ status: 429 }), t.auth.errorLimited);
  assert.equal(panelFailureText({ status: 500 }), t.totp.setupFailed);
});
