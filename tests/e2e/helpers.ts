// Общий стенд e2e: собранные данные, сервер игр и эталонный хаб.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { chromium, type Browser } from 'playwright';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlayServer } from '../../apps/play-server/src/server.ts';
import { FACTOR_POLICY, totpCode, totpSecret } from '../../packages/db/src/auth-factor-crypto.ts';

const ROOT = new URL('../../', import.meta.url).pathname;

/** Версия игры из её game.json: тесты не должны ломаться при выпуске новой версии. */
export function gameVersion(id: string): string {
  return (JSON.parse(readFileSync(join(ROOT, 'games', id, 'game.json'), 'utf8')) as { version: string }).version;
}

export function buildData(): string {
  const data = mkdtempSync(join(tmpdir(), 'gf-e2e-'));
  for (const cmd of [['build'], ['export']]) {
    const r = spawnSync(process.execPath, [join(ROOT, 'tools/gf.ts'), ...cmd], {
      env: { ...process.env, GF_DATA_DIR: data },
      encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error(`gf ${cmd.join(' ')}: ${r.stderr}`);
  }
  return data;
}

/**
 * Chromium без GPU рисует WebGL программно (SwiftShader). Молчаливый откат на него
 * объявлен устаревшим - флаг включает его явно, иначе Three.js однажды останется без WebGL.
 * GF_CHROMIUM_PATH - готовый браузер, когда скачать свой нельзя (облачная среда агента, П-030).
 */
export function launchBrowser(): Promise<Browser> {
  return chromium.launch({
    args: ['--enable-unsafe-swiftshader'],
    executablePath: process.env.GF_CHROMIUM_PATH || undefined,
  });
}

export function listen(server: Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
}

export function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

export async function startPlay(data: string, hubOrigins: string[]): Promise<{ server: Server; port: number }> {
  const server = createPlayServer({ baseHost: 'play.localhost', port: 0, host: '127.0.0.1', hubOrigins, dataDir: data });
  return { server, port: await listen(server) };
}

/** Эталонный хаб: страница с iframe и мостом из packages/hub-bridge, TS отдаётся без сборщика. */
export function mockHub(config: () => { gameId: string; gameOrigin: string }): Server {
  const html = readFileSync(join(ROOT, 'tests/e2e/fixtures/mock-hub.html'), 'utf8');
  const bridge = stripTypeScriptTypes(readFileSync(join(ROOT, 'packages/hub-bridge/src/index.ts'), 'utf8'));
  return createServer((req, res) => {
    if (req.url === '/') {
      // "<" экранируется, чтобы конфиг не мог закрыть <script>.
      const cfg = JSON.stringify(config()).replace(/</g, '\\u003c');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html.replace('__CONFIG__', cfg));
    } else if (req.url === '/bridge.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(bridge);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
}

/** Свободный порт: занять нулевой и отпустить. Нужен заранее - хаб и сервер игр ссылаются друг на друга. */
export async function freePort(): Promise<number> {
  const s = createServer();
  const port = await listen(s);
  await close(s);
  return port;
}

export interface Hub {
  origin: string;
  stop(): Promise<void>;
}

/**
 * Настоящий хаб (apps/hub) из готовой сборки `pnpm hub:build`: так e2e проверяет то же,
 * что поедет на сервер, а не режим разработки.
 */
export async function startHub(opts: { port: number; dataDir: string; playPort: number; env?: Record<string, string> }): Promise<Hub> {
  const dir = join(ROOT, 'apps/hub');
  if (!existsSync(join(dir, '.next/BUILD_ID'))) throw new Error('хаб не собран: сначала pnpm hub:build');
  const child: ChildProcess = spawn(
    process.execPath,
    [join(dir, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(opts.port)],
    {
      cwd: dir,
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: '1',
        GF_DATA_DIR: opts.dataDir,
        GF_PLAY_PUBLIC_ORIGIN_TEMPLATE: `http://{id}.play.localhost:${opts.playPort}`,
        ...opts.env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let log = '', tail = '';
  // Строки "gf-auth:" (без значений: sqlstate и имя действия) - в вывод теста, иначе отказ B в CI виден только как тайм-аут страницы.
  const surface = (d: Buffer | string): void => {
    tail += d;
    const lines = tail.split('\n');
    tail = lines.pop() ?? '';
    for (const line of lines) if (line.includes('gf-auth:')) console.error(`# хаб :${opts.port}: ${line}`);
  };
  child.stdout?.on('data', (d) => { log += d; surface(d); });
  child.stderr?.on('data', (d) => { log += d; surface(d); });

  const origin = `http://localhost:${opts.port}`;
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`хаб упал при старте:\n${log}`);
    try {
      const r = await fetch(`http://127.0.0.1:${opts.port}/`);
      if (r.ok) break;
    } catch {
      // ещё не слушает
    }
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`хаб не ответил за 30 с:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return {
    origin,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill();
      }),
  };
}

export const OWNER = { email: 'owner@e2e.test', name: 'Владелец', password: 'e2e owner password 1' };
/** Учётка без обязательного второго фактора: owner одним паролем не входит (B). */
export const MEMBER = { email: 'developer@e2e.test', name: 'Разработчик', password: 'e2e developer password 1' };
/** TOTP владельца для этого процесса: prepareAuthDb заводит его в базе заново. */
export const OWNER_TOTP = totpSecret();

/**
 * База для e2e входа: настоящий Postgres из GF_E2E_PG (в CI - сервис той же версии, что прод).
 * Миграции и роль хаба - как на проде (migrate.ts), владелец - командой admin.ts, developer и
 * TOTP владельца - seed-auth.ts; хаб потом ходит в базу ролью gf_hub, не владельцем.
 * Возвращает окружение для startHub.
 */
export function prepareAuthDb(hubOrigin: string): Record<string, string> {
  const owner = process.env.GF_E2E_PG;
  if (!owner) throw new Error('GF_E2E_PG не задан: e2e входа нужен Postgres (в CI - сервис postgres)');
  const dir = mkdtempSync(join(tmpdir(), 'gf-e2e-auth-'));
  const hubPassword = randomBytes(18).toString('base64url'), authPassword = randomBytes(18).toString('base64url');
  const files = { hub: join(dir, 'hub'), secret: join(dir, 'secret'), admin: join(dir, 'admin'),
    member: join(dir, 'member'), factorKey: join(dir, 'factor-key'), totp: join(dir, 'totp'), auth: join(dir, 'auth') };
  writeFileSync(files.hub, hubPassword);
  writeFileSync(files.auth, authPassword);
  writeFileSync(files.secret, randomBytes(32).toString('base64url'));
  writeFileSync(files.admin, OWNER.password);
  writeFileSync(files.member, MEMBER.password);
  writeFileSync(files.factorKey, randomBytes(32));
  writeFileSync(files.totp, OWNER_TOTP);
  const db = join(ROOT, 'packages/db/src');
  const run = (args: string[], env: Record<string, string>): void => {
    const r = spawnSync(process.execPath, args, { cwd: join(ROOT, 'packages/db'), env: { ...process.env, GF_DATABASE_URL: owner, ...env }, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${args.join(' ')}: ${r.stderr}${r.stdout}`);
  };
  run([join(db, 'migrate.ts')], { GF_DB_HUB_PASSWORD_FILE: files.hub, GF_DB_AUTH_PASSWORD_FILE: files.auth });
  // Владелец мог остаться от прошлого файла тестов - тогда только пароль.
  try {
    run([join(db, 'admin.ts'), 'create-owner', '--email', OWNER.email, '--name', OWNER.name], { GF_ADMIN_PASSWORD_FILE: files.admin });
  } catch {
    run([join(db, 'admin.ts'), 'set-password', '--email', OWNER.email], { GF_ADMIN_PASSWORD_FILE: files.admin });
  }
  run([join(ROOT, 'tests/e2e/seed-auth.ts'), MEMBER.email, MEMBER.name, files.member, files.factorKey, files.totp, OWNER.email], {});
  // Бюджеты B живут в базе и переживают прошлые файлы тестов: каждый файл начинает со свежих.
  resetAuthBudgets();
  const url = new URL(owner);
  url.username = 'gf_hub';
  url.password = hubPassword;
  // Процедуры B - ролью gf_auth, как будет на проде: у gf_hub на них нет EXECUTE.
  const authUrl = new URL(owner);
  authUrl.username = 'gf_auth';
  authUrl.password = authPassword;
  return { GF_DATABASE_URL: url.toString(), GF_HUB_ORIGIN: hubOrigin, GF_AUTH_SECRET_FILE: files.secret,
    GF_AUTH_FACTOR_KEY_FILE: files.factorKey, GF_AUTH_DATABASE_URL: authUrl.toString() };
}

const lastSteps = new Map<string, number>();
/**
 * Следующий код TOTP для секрета. B принимает шаг один раз и только в окне +-window от часов сервера,
 * поэтому каждый новый вход тем же секретом - следующим шагом. Если счёт ушёл вперёд окна
 * (несколько входов подряд за один шаг), ждём, пока часы догонят: иначе сервер верно отвечает отказом.
 */
export async function nextTotp(secret: string): Promise<string> {
  const step = Math.max(Math.floor(Date.now() / FACTOR_POLICY.stepMs), (lastSteps.get(secret) ?? -1) + 1);
  lastSteps.set(secret, step);
  const ready = (step - FACTOR_POLICY.window) * FACTOR_POLICY.stepMs + 1000;
  if (Date.now() < ready) await new Promise((resolve) => setTimeout(resolve, ready - Date.now()));
  return totpCode(secret, step);
}

/**
 * Свежие счётчики бюджета B (5 выдач контекстов входа на пользователя за 15 минут). Сценарий,
 * которому нужно больше входов подряд, зовёт это до них: иначе сервер молча отказывает на шестом.
 */
export function resetAuthBudgets(): void {
  const owner = process.env.GF_E2E_PG;
  if (!owner) throw new Error('GF_E2E_PG не задан');
  const r = spawnSync(process.execPath, [join(ROOT, 'tests/e2e/reset-budgets.ts')],
    { cwd: join(ROOT, 'packages/db'), env: { ...process.env, GF_DATABASE_URL: owner }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`reset-budgets: ${r.stderr}${r.stdout}`);
}
