// Прод-конфиг (deploy/compose.prod.yml) и CI держатся вместе: то, что легко разъехать молча.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const compose = readFileSync(new URL('deploy/compose.prod.yml', ROOT), 'utf8');
const ci = readFileSync(new URL('.github/workflows/ci.yml', ROOT), 'utf8');

/** Блок сервиса compose: от "  имя:" до следующего сервиса того же отступа. */
function service(name: string): string {
  const m = compose.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z]+:\\n|\\nvolumes:)`));
  assert.ok(m, `сервис ${name} не найден`);
  return m[1]!;
}

test('Postgres в CI - тот же образ по digest, что db на проде (Dependabot обновляет только compose)', () => {
  const prod = compose.match(/image: (postgres:[^\s]+@sha256:[0-9a-f]{64})/)?.[1];
  assert.ok(prod, 'нет образа db по digest');
  assert.ok(ci.includes(`image: ${prod}`), `в ci.yml другой образ Postgres - поставить ${prod}`);
});

test('хаб ходит в базу ролью gf_hub, пароля владельца базы у него нет (D-051)', () => {
  const hub = service('hub');
  assert.match(hub, /GF_DB_USER: gf_hub/);
  assert.match(hub, /GF_DB_PASSWORD_FILE: \/run\/secrets\/gf_db_hub_password/);
  assert.doesNotMatch(hub, /gf_db_password\b/);
  assert.match(hub, /GF_AUTH_SECRET_FILE: \/run\/secrets\/gf_auth_secret/);
  assert.match(hub, /GF_HUB_ORIGIN: https:\/\/games\.youranus\.ru\n/);
});

test('роль хаба заводит migrate: у него пароль роли хаба, у play и games секретов нет', () => {
  assert.match(service('migrate'), /GF_DB_HUB_PASSWORD_FILE: \/run\/secrets\/gf_db_hub_password/);
  for (const name of ['play', 'games']) assert.doesNotMatch(service(name), /secrets/, name);
});

// Файловые секреты читает код, а подключает их compose: забытая строка видна только на проде
// (хаб или migrate не стартует). Поэтому каждая GF_*_FILE из кода - в сервисе или в списке
// осознанных исключений.
const overlay = readFileSync(new URL('deploy/compose.mail.overlay.yml', ROOT), 'utf8');

function fileVars(paths: string[]): Set<string> {
  const found = new Set<string>();
  for (const path of paths) {
    for (const [name] of readFileSync(new URL(path, ROOT), 'utf8').matchAll(/\bGF_[A-Z0-9_]+_FILE\b/g)) found.add(name);
  }
  return found;
}
function walk(dir: string): string[] {
  return readdirSync(new URL(dir, ROOT), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${dir}${e.name}/`) : /\.tsx?$/.test(e.name) && !/\.(test|pgtest)\.tsx?$/.test(e.name) ? [`${dir}${e.name}`] : []);
}
// Необязательные кольца старых ключей (ротация) и e2e-пароль команды admin.ts.
const OPTIONAL = new Set(['GF_AUTH_MAIL_OLD_KEY_FILES', 'GF_AUTH_FACTOR_OLD_KEY_FILES', 'GF_ADMIN_PASSWORD_FILE']);

test('каждый GF_*_FILE, который читает хаб, есть в hub (compose.prod.yml или почтовом overlay)', () => {
  const read = fileVars([...walk('apps/hub/src/'), 'packages/db/src/index.ts', 'packages/db/src/auth-crypto.ts', 'packages/db/src/auth-factor-crypto.ts']);
  const hub = service('hub') + overlay;
  const missing = [...read].filter((v) => !OPTIONAL.has(v) && !new RegExp(`\\b${v}:`).test(hub));
  assert.deepEqual(missing, [], 'код хаба читает файл, которого нет в compose');
  assert.ok(read.has('GF_DB_AUTH_PASSWORD_FILE') && read.has('GF_AUTH_FACTOR_KEY_FILE'), 'сканер ничего не нашёл');
});

test('каждый GF_*_FILE, который читает migrate, есть в migrate (compose.prod.yml)', () => {
  const read = fileVars(['packages/db/src/migrate.ts', 'packages/db/src/index.ts']);
  const block = service('migrate');
  const missing = [...read].filter((v) => !new RegExp(`\\b${v}:`).test(block));
  assert.deepEqual(missing, [], 'migrate читает файл, которого нет в compose');
  assert.ok(read.has('GF_DB_AUTH_PASSWORD_FILE'));
});

test('каждый файловый секрет сервиса объявлен в secrets: и подключён списком; письма по умолчанию выключены', () => {
  for (const name of ['hub', 'migrate']) {
    const block = service(name);
    const mounted = [...block.matchAll(/\/run\/secrets\/([a-z_]+)/g)].map((m) => m[1]!);
    const listed = block.match(/secrets: \[([^\]]+)\]/)?.[1]?.split(',').map((x) => x.trim()) ?? [];
    for (const s of new Set(mounted)) assert.ok(listed.includes(s), `${name}: ${s} не в secrets`);
    for (const s of listed) assert.match(compose, new RegExp(`\\n  ${s}:\\n    file: \\./secrets/`), `${s} не объявлен`);
  }
  assert.match(service('hub'), /GF_AUTH_ACTIONS_ENABLED: \$\{GF_AUTH_ACTIONS_ENABLED:-off\}/);
  assert.match(service('hub'), /GF_AUTH_MAIL_DISPATCHER: \$\{GF_AUTH_MAIL_DISPATCHER:-off\}/);
});
