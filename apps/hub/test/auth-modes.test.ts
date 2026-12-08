// Режимы писем (D-074): `on` и прежний `closed-test` включают, прочее - нет; диспетчер без действий не работает.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authActionsEnabled, authModesWarning, mailDispatcherEnabled } from '../src/lib/auth-modes.ts';

test('on и closed-test включают действия, всё остальное - нет', () => {
  for (const value of ['on', 'closed-test']) assert.equal(authActionsEnabled({ GF_AUTH_ACTIONS_ENABLED: value }), true, value);
  for (const value of [undefined, '', 'off', 'ON', 'true', '1', 'closed']) {
    assert.equal(authActionsEnabled({ GF_AUTH_ACTIONS_ENABLED: value }), false, String(value));
  }
});

test('диспетчер: нужны оба режима; одна метка диспетчера действия не включает', () => {
  assert.equal(mailDispatcherEnabled({ GF_AUTH_ACTIONS_ENABLED: 'on', GF_AUTH_MAIL_DISPATCHER: 'on' }), true);
  assert.equal(mailDispatcherEnabled({ GF_AUTH_ACTIONS_ENABLED: 'closed-test', GF_AUTH_MAIL_DISPATCHER: 'closed-test' }), true);
  assert.equal(mailDispatcherEnabled({ GF_AUTH_ACTIONS_ENABLED: 'on', GF_AUTH_MAIL_DISPATCHER: 'off' }), false);
  assert.equal(mailDispatcherEnabled({ GF_AUTH_ACTIONS_ENABLED: 'off', GF_AUTH_MAIL_DISPATCHER: 'on' }), false);
  assert.equal(authActionsEnabled({ GF_AUTH_MAIL_DISPATCHER: 'on' }), false);
});

test('предупреждение при старте: действия включены, диспетчера нет; в остальных случаях тишина, значений в тексте нет', () => {
  const warning = authModesWarning({ GF_AUTH_ACTIONS_ENABLED: 'on', GF_AUTH_MAIL_DISPATCHER: 'off' });
  assert.match(warning ?? '', /GF_AUTH_MAIL_DISPATCHER/);
  assert.ok(authModesWarning({ GF_AUTH_ACTIONS_ENABLED: 'closed-test' }));
  assert.equal(authModesWarning({ GF_AUTH_ACTIONS_ENABLED: 'on', GF_AUTH_MAIL_DISPATCHER: 'on' }), null);
  assert.equal(authModesWarning({}), null);
  assert.equal(authModesWarning({ GF_AUTH_ACTIONS_ENABLED: 'off', GF_AUTH_MAIL_DISPATCHER: 'on' }), null);
});
