// Состояние второго фактора для страницы учётки: включён ли TOTP. Обязательность - по роли (страница учётки):
// snapshot.required истинно для любого активного TOTP и кнопку "Отключить" скрыло бы у участника.
// Читается процедурой B (gf_b_snapshot) ролью auth; без неё панель просто не показывается.
import { factorStore } from '@gf/db';
import { authDb } from './db.ts';

export interface FactorStatus { enabled: boolean }

export async function factorStatus(email: string): Promise<FactorStatus | null> {
  const db = authDb();
  if (!db) return null;
  try {
    const snapshot = await factorStore(db).snapshot(email.trim().toLowerCase(), null);
    return snapshot ? { enabled: snapshot.factor?.state === 'active' } : null;
  } catch {
    // Только "панели нет": причина (текст ошибки драйвера) в журнал не идёт.
    return null;
  }
}
