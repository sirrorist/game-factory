// Страницы почты (G4): запрос сброса и подтверждения, ответ одинаков для известного и неизвестного
// адреса, недействительная ссылка не раскрывает причину, ссылка "Забыли пароль?" на входе. Письма
// не отправляются: диспетчер выключен (GF_AUTH_MAIL_DISPATCHER не задан) - очередь лишь пополняется;
// выдачу ссылки, срок и одноразовость проверяют pgtest базы с фейковым транспортом.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { Browser } from 'playwright';
import { buildData, close, freePort, launchBrowser, MEMBER, prepareAuthDb, startHub, startPlay, type Hub } from './helpers.ts';
import { t } from '../../apps/hub/src/i18n/index.ts';

let hub: Hub;
let play: { server: Server; port: number };
let browser: Browser;

before(async () => {
  const data = buildData();
  const hubPort = await freePort();
  const origin = `http://localhost:${hubPort}`;
  const keyFile = join(mkdtempSync(join(tmpdir(), 'gf-e2e-mail-')), 'mail-key');
  writeFileSync(keyFile, randomBytes(32));
  play = await startPlay(data, [origin]);
  hub = await startHub({ port: hubPort, dataDir: data, playPort: play.port,
    env: { ...prepareAuthDb(origin), GF_AUTH_ACTIONS_ENABLED: 'closed-test', GF_AUTH_MAIL_KEY_FILE: keyFile } });
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  await hub?.stop();
  if (play) await close(play.server);
});

test('сброс пароля: один и тот же ответ для известной и неизвестной почты', async () => {
  const page = await browser.newPage();
  const texts: string[] = [];
  for (const email of [MEMBER.email, 'nobody@e2e.test']) {
    await page.goto(`${hub.origin}/account/reset-password`);
    await page.getByLabel(t.auth.email).fill(email);
    await page.getByRole('button', { name: t.mail.requestReset }).click();
    texts.push((await page.getByTestId('mail-message').textContent()) ?? '');
  }
  assert.equal(texts[0], t.mail.sent);
  assert.equal(texts[1], texts[0]);
  await page.close();
});

test('подтверждение и сброс по недействительной ссылке: отказ без причины, чужие параметры - 404', async () => {
  const page = await browser.newPage();
  const token = 'A'.repeat(43);
  await page.goto(`${hub.origin}/account/verify-email?token=${token}`);
  await page.getByRole('button', { name: t.mail.confirmVerify }).click();
  assert.equal(await page.getByTestId('mail-message').textContent(), t.mail.invalid);
  await page.goto(`${hub.origin}/account/reset-password?token=${token}`);
  await page.getByLabel(t.auth.newPassword).fill('какой-то новый пароль 1');
  await page.getByRole('button', { name: t.mail.saveNewPassword }).click();
  assert.equal(await page.getByTestId('mail-message').textContent(), t.mail.invalid);
  assert.equal((await page.goto(`${hub.origin}/account/reset-password?token=${token}&x=1`))?.status(), 404);
  assert.equal((await page.goto(`${hub.origin}/account/reset-password?token=short`))?.status(), 404);
  await page.close();
});

test('на входе есть ссылка "Забыли пароль?", у подтверждённой почты предупреждения в учётке нет', async () => {
  const page = await browser.newPage();
  await page.goto(`${hub.origin}/login`);
  await page.getByRole('link', { name: t.auth.forgot }).click();
  await page.waitForURL(`${hub.origin}/account/reset-password`);
  await page.goto(`${hub.origin}/login`);
  await page.getByLabel(t.auth.email).fill(MEMBER.email);
  await page.getByLabel(t.auth.password).fill(MEMBER.password);
  await page.getByRole('button', { name: t.auth.submitLogin, exact: true }).click();
  await page.waitForURL(`${hub.origin}/account`);
  assert.equal(await page.getByTestId('email-unverified').count(), 0);
  // Подсказка в свёрнутой панели (aria-hidden): пользователь её раскрывает, и только тогда ссылка доступна.
  await page.getByRole('button', { name: t.mail.changePassword }).click();
  assert.equal(await page.getByRole('link', { name: t.mail.passwordHelpLink }).count(), 1);
  await page.close();
});
