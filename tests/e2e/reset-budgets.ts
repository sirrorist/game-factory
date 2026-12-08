// Сброс счётчиков бюджета B (auth_private.counters) в базе e2e. Бюджет выдачи контекстов входа - 5 на
// пользователя за 15 минут и живёт в базе: он переживает перезапуск хаба и смену файла тестов, поэтому
// шестой вход участника подряд (в одном файле или в следующем) получает молчаливый отказ без записи в журнал.
// Сами бюджеты и их исчерпание проверяют pgtest базы; e2e нужны свежие счётчики для каждого сценария.
// Запускается ролью-владельцем базы (GF_DATABASE_URL).

import { sql } from '../../packages/db/node_modules/drizzle-orm/index.js';
import { createDb } from '../../packages/db/src/index.ts';

const url = process.env.GF_DATABASE_URL;
if (!url) throw new Error('reset-budgets: GF_DATABASE_URL не задан');
const { db, close } = createDb(url);
try {
  await db.execute(sql`delete from auth_private.counters`);
} finally {
  await close();
}
