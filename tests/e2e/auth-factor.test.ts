// Второй фактор участника через интерфейс (G2, D-066, D-071): включение TOTP в /account (QR, секрет,
// подтверждение кодом, коды восстановления один раз), вход паролем и кодом, восстановление по
// коду с новым паролем и новым секретом, отключение. Участник (developer) после теста - как до него:
// пароль прежний, фактора нет (seed-auth.ts сверх этого сбрасывает фактор при каждом запуске).

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { Browser, Page } from 'playwright';
import { buildData, close, freePort, launchBrowser, MEMBER, prepareAuthDb, startHub, startPlay, type Hub } from './helpers.ts';
import { t } from '../../apps/hub/src/i18n/index.ts';
import { totpCode } from '../../packages/db/src/auth-factor-crypto.ts';

let hub: Hub;
let play: { server: Server; port: number };
let browser: Browser;

before(async () => {
  const data = buildData();
  const hubPort = await freePort();
  play = await startPlay(data, [`http://localhost:${hubPort}`]);
  hub = await startHub({ port: hubPort, dataDir: data, playPort: play.port, env: prepareAuthDb(`http://localhost:${hubPort}`) });
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  await hub?.stop();
  if (play) await close(play.server);
});

/** Код одного шага принимается один раз: следующий вход - следующим шагом (окно B пускает). */
let lastStep = -1;
function code(secret: string): string {
  const step = Math.max(Math.floor(Date.now() / 30000), lastStep + 1);
  lastStep = step;
  return totpCode(secret, step);
}

async function passwordStep(page: Page, password: string): Promise<void> {
  await page.goto(`${hub.origin}/login`);
  await page.getByLabel('Почта').fill(MEMBER.email);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
}

/** Закрывает окно кодов: они показаны один раз, окно не закрывается без отметки. */
async function takeCodes(page: Page): Promise<string[]> {
  const list = page.getByTestId('recovery-codes');
  await list.waitFor();
  const codes = (await list.locator('code').allTextContents()).map(c => c.trim());
  assert.ok(codes.length >= 8, `кодов: ${codes.length}`);
  assert.equal(await page.getByTestId('codes-done').isDisabled(), true, 'без отметки закрыть нельзя');
  await page.keyboard.press('Escape');
  assert.equal(await list.isVisible(), true, 'Escape окно не закрывает');
  await page.getByTestId('codes-saved').check();
  await page.getByTestId('codes-done').click();
  return codes;
}

test('включение, вход с кодом, восстановление по коду с новым паролем, отключение', async () => {
  const page = await browser.newPage();
  await passwordStep(page, MEMBER.password);
  await page.waitForURL(`${hub.origin}/account`);
  assert.equal(await page.getByTestId('totp-state').textContent(), t.totp.stateOff);

  // Включение: QR и ручной секрет, подтверждение кодом, коды один раз, затем вход заново.
  await page.getByTestId('totp-enable').click();
  await page.getByTestId('totp-qr').waitFor();
  const first = ((await page.getByTestId('totp-secret').textContent()) ?? '').trim();
  assert.match(first, /^[A-Z2-7]{32}$/);
  await page.getByLabel(t.totp.code).fill(code(first));
  await page.getByRole('button', { name: t.totp.confirm }).click();
  const codes = await takeCodes(page);
  await page.waitForURL(`${hub.origin}/login`);

  // Вход: пароль, затем код.
  await passwordStep(page, MEMBER.password);
  await page.getByTestId('totp-form').waitFor();
  await page.getByLabel(t.auth.totpCode, { exact: true }).fill(code(first));
  await page.getByRole('button', { name: t.auth.totpSubmit }).click();
  await page.waitForURL(`${hub.origin}/account`);
  assert.equal(await page.getByTestId('totp-state').textContent(), t.totp.stateOn);
  await page.getByTestId('sign-out').click();
  await page.getByTestId('sign-in-link').waitFor();

  // Восстановление: код восстановления -> новый секрет и новый пароль (тот же пароль подходит).
  await page.goto(`${hub.origin}/login`);
  await page.getByTestId('open-backup').click();
  await page.getByLabel(t.auth.email).fill(MEMBER.email);
  await page.getByLabel(t.auth.backupCode).fill(codes[0]!);
  await page.getByRole('button', { name: t.auth.recoverSubmit }).click();
  await page.getByTestId('totp-qr').waitFor();
  const second = ((await page.getByTestId('totp-secret').textContent()) ?? '').trim();
  assert.notEqual(second, first, 'новый секрет');
  await page.getByLabel(t.auth.newPassword).fill(MEMBER.password);
  await page.getByLabel(t.totp.code).fill(code(second));
  await page.getByRole('button', { name: t.totp.confirm }).click();
  await takeCodes(page);
  await page.getByTestId('login-notice').waitFor();

  // Старый секрет больше не годится, новый - да; использованный код восстановления погашен.
  await passwordStep(page, MEMBER.password);
  await page.getByTestId('totp-form').waitFor();
  await page.getByLabel(t.auth.totpCode, { exact: true }).fill(code(first));
  await page.getByRole('button', { name: t.auth.totpSubmit }).click();
  await page.getByTestId('login-error').waitFor();
  await passwordStep(page, MEMBER.password);
  await page.getByTestId('totp-form').waitFor();
  await page.getByLabel(t.auth.totpCode, { exact: true }).fill(code(second));
  await page.getByRole('button', { name: t.auth.totpSubmit }).click();
  await page.waitForURL(`${hub.origin}/account`);

  // Отключение (участнику фактор не обязателен): снова вход одним паролем.
  await page.getByRole('button', { name: t.totp.disable }).click();
  await page.waitForURL(`${hub.origin}/login`);
  await passwordStep(page, MEMBER.password);
  await page.waitForURL(`${hub.origin}/account`);
  assert.equal(await page.getByTestId('totp-state').textContent(), t.totp.stateOff);
  await page.close();
});
