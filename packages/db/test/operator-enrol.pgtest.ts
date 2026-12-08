// `operator-enrol` на PGlite: SQL-процедура gf_b_operator_enrol через CLI-обёртку. Права ролей PGlite
// не проверяет (П-086) - запрет роли gf_auth держат auth-factors.pgtest.ts и нативный CI.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import { account, accessEvents, passkey, schema, session, user } from '../src/index.ts';
import { authFactors, authContexts } from '../src/auth-factor-schema.ts';
import { bearerHash, factorKeys, totpSecret } from '../src/auth-factor-crypto.ts';
import { createOwner, hashPassword } from '../src/admin.ts';
import { changeUserAccess } from '../src/access.ts';
import { operatorEnrol } from '../src/operator-enrol.ts';
import { MIGRATIONS_DIR } from '../src/migrations.ts';

const pg = new PGlite(), db = drizzle(pg, { schema });
before(async () => { await migrate(db, { migrationsFolder: MIGRATIONS_DIR }); });
after(() => pg.close());

const PASSWORD = 'new correct horse battery';

test('operator-enrol: первая настройка owner - новый пароль, одноразовый токен только хешем, роль прежняя', async () => {
  const id = await createOwner(db, 'first@test', 'Владелец', 'old correct horse battery');
  const { userId, token } = await operatorEnrol(db, { email: ' First@Test ', password: PASSWORD, reason: 'Первая настройка owner' }, hashPassword);
  assert.equal(userId, id);
  const [acc] = await db.select().from(account).where(eq(account.userId, id));
  assert.equal(acc?.password?.split(':')[0]?.length, 32, 'пароль заменён хешем Better Auth');
  assert.equal((await hashPassword(PASSWORD, acc!.password!.split(':')[0])), acc!.password);
  const [ctx] = await db.select().from(authContexts).where(eq(authContexts.tokenHash, bearerHash(token)));
  assert.equal(ctx?.purpose, 'enrol-token');
  assert.equal(ctx?.state, 'active');
  assert.equal((await db.select().from(authContexts).where(eq(authContexts.tokenHash, token))).length, 0, 'токен открытым текстом в базу не попадает');
  assert.equal((await db.select().from(user).where(eq(user.id, id)))[0]?.role, 'owner');
});

test('operator-enrol: замена пароля отзывает факторы, passkey и сессии; повтор гасит прежний токен', async () => {
  const id = await createOwner(db, 'second@test', 'Владелец 2', 'old correct horse battery');
  const factorId = randomUUID();
  await db.insert(authFactors).values({ id: factorId, userId: id, kind: 'totp', state: 'active',
    ...factorKeys([Buffer.alloc(32, 7)]).seal(totpSecret(), id, factorId), createdAt: new Date() });
  await db.insert(session).values({ id: randomUUID(), token: 'synthetic-session', userId: id, expiresAt: new Date(Date.now() + 60_000) });
  await db.insert(passkey).values({ id: randomUUID(), userId: id, publicKey: 'k', credentialID: 'c-' + id, counter: 0, deviceType: 'singleDevice', backedUp: false });
  const first = await operatorEnrol(db, { email: 'second@test', password: PASSWORD, reason: 'Потерян телефон' }, hashPassword);
  assert.equal((await db.select().from(authFactors).where(eq(authFactors.userId, id))).length, 0);
  assert.equal((await db.select().from(session).where(eq(session.userId, id))).length, 0);
  assert.equal((await db.select().from(passkey).where(eq(passkey.userId, id))).length, 0);
  const second = await operatorEnrol(db, { email: 'second@test', password: PASSWORD, reason: 'Повтор' }, hashPassword);
  const state = async (t: string) => (await db.select().from(authContexts).where(eq(authContexts.tokenHash, bearerHash(t))))[0]?.state;
  assert.equal(await state(first.token), 'spent', 'прежний токен погашен');
  assert.equal(await state(second.token), 'active');
});

test('operator-enrol: неизвестная и неактивная учётка - отказ, база не меняется', async () => {
  await assert.rejects(operatorEnrol(db, { email: 'nobody@test', password: PASSWORD, reason: 'нет такого' }, hashPassword), /не найдена/);
  const id = await createOwner(db, 'blocked@test', 'Заблокирован', 'old correct horse battery');
  await changeUserAccess(db, { actor: { kind: 'operator' }, targetUserId: id, status: 'suspended', reason: 'тест' });
  await assert.rejects(operatorEnrol(db, { email: 'blocked@test', password: PASSWORD, reason: 'заблокирован' }, hashPassword), /отказала/);
  const noCredential = await createOwner(db, 'nocred@test', 'Без пароля', 'old correct horse battery');
  await db.delete(account).where(eq(account.userId, noCredential));
  await assert.rejects(operatorEnrol(db, { email: 'nocred@test', password: PASSWORD, reason: 'нет входа по паролю' }, hashPassword), /отказала/);
});

test('operator-enrol: журнал доступа - одно событие actor=operator с причиной из --reason, поколение +1, system нет', async () => {
  const id = await createOwner(db, 'audit@test', 'Журнал', 'old correct horse battery');
  const before = (await db.select().from(user).where(eq(user.id, id)))[0]!.securityGeneration;
  const mark = (await db.select().from(accessEvents).where(eq(accessEvents.targetUserId, id))).length;
  await operatorEnrol(db, { email: 'audit@test', password: PASSWORD, reason: 'Проверка журнала' }, hashPassword);
  const events = (await db.select().from(accessEvents).where(eq(accessEvents.targetUserId, id))).slice(mark);
  assert.equal(events.some(e => e.actorKind === 'system'), false, 'ни одного события system');
  assert.ok(events.length >= 1 && events.every(e => e.actorKind === 'operator' && e.reason === 'Проверка журнала'), JSON.stringify(events));
  assert.equal((await db.select().from(user).where(eq(user.id, id)))[0]!.securityGeneration, before + 1, 'поколение +1');
});

test('operator-enrol: повтор (guard уже есть) - поколение снова ровно +1, а не +2', async () => {
  const id = await createOwner(db, 'twice@test', 'Дважды', 'old correct horse battery');
  const generation = async () => (await db.select().from(user).where(eq(user.id, id)))[0]!.securityGeneration;
  for (const round of [1, 2, 3]) {
    const before = await generation();
    await operatorEnrol(db, { email: 'twice@test', password: PASSWORD, reason: `Повтор ${round}` }, hashPassword);
    assert.equal(await generation(), before + 1, `заход ${round}`);
  }
});
