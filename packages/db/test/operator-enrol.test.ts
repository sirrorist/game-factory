// Проверки CLI `operator-enrol`, которым не нужна база: ввод отвергается до обращения к ней.
// Поведение процедуры - в operator-enrol.pgtest.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReason, operatorEnrol } from '../src/operator-enrol.ts';
import type { AnyDb } from '../src/index.ts';

// База, любое обращение к которой - провал теста: ввод должен отвергаться раньше.
const noDb = new Proxy({}, { get() { throw new Error('обращение к базе'); } }) as unknown as AnyDb;
const hash = async (): Promise<string> => { throw new Error('хеш не нужен'); };

test('checkReason: обрезает пробелы, отвергает пустое, длинное и управляющие символы', () => {
  assert.equal(checkReason('  первая настройка owner  '), 'первая настройка owner');
  assert.throws(() => checkReason('   '), /от 1 до 1000/);
  assert.throws(() => checkReason('я'.repeat(1001)), /от 1 до 1000/);
  assert.equal(checkReason('я'.repeat(1000)).length, 1000);
  assert.throws(() => checkReason('строка\nвторая'), /управляющих/);
  assert.throws(() => checkReason('с\u0000нулём'), /управляющих/);
});

test('operatorEnrol: короткий пароль и плохая причина отвергаются до базы', async () => {
  await assert.rejects(operatorEnrol(noDb, { email: 'o@test', password: 'short', reason: 'нужно' }, hash), /короче/);
  await assert.rejects(operatorEnrol(noDb, { email: 'o@test', password: 'correct horse battery', reason: '' }, hash), /причина/);
});
