// Аварийный вход оператора в закрытый B (D-066): первая настройка owner, замена пароля, отзыв всех
// факторов. Вся работа - в SQL-процедуре `gf_b_operator_enrol` (миграция 0004): она одной транзакцией
// ставит новый пароль, удаляет TOTP, backup-коды, passkey и сессии, поднимает поколение и выдаёт
// одноразовый enrol-токен на 5 минут. Роль учётки не меняется. Процедура не выдана роли `gf_auth`,
// поэтому команда идёт только подключением владельца базы (контейнер `migrate`), как `admin.ts`.
//
// Токен - секрет: в базе только его sha256, наружу он выходит один раз - в вывод команды.

import { eq, sql } from 'drizzle-orm';
import { bearerHash, randomBearer } from './auth-factor-crypto.ts';
import { user, type AnyDb } from './index.ts';
import { MIN_PASSWORD_LENGTH } from './policy.ts';

/** Срок enrol-токена зашит в процедуре; здесь - только для подсказки оператору. */
export const ENROL_TOKEN_MINUTES = 5;

export interface OperatorEnrolInput {
  email: string;
  /** Новый пароль открытым текстом: хешируется здесь, дальше не уходит. */
  password: string;
  /** Причина - в журнал доступа (до 1000 символов, без управляющих). */
  reason: string;
}

/** Причина попадает в журнал доступа: пустая или с управляющими символами процедура отвергнет. */
export function checkReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length < 1 || trimmed.length > 1000) throw new Error('причина: от 1 до 1000 символов');
  if (/[\u0000-\u001f\u007f-\u009f]/.test(trimmed)) throw new Error('причина: без управляющих символов');
  return trimmed;
}

type Hasher = (password: string) => Promise<string>;

/**
 * Выдать enrol-токен. `hash` передаётся снаружи, чтобы пакет не зависел от `admin.ts` (тот импортирует
 * этот модуль ради команды) - цикла нет.
 */
export async function operatorEnrol(db: AnyDb, input: OperatorEnrolInput, hash: Hasher): Promise<{ userId: string; token: string }> {
  if (input.password.length < MIN_PASSWORD_LENGTH) throw new Error(`пароль короче ${MIN_PASSWORD_LENGTH} символов`);
  const reason = checkReason(input.reason);
  const email = input.email.trim().toLowerCase();
  const [target] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  if (!target) throw new Error('учётка не найдена');
  const token = randomBearer();
  const passwordHash = await hash(input.password);
  const result = await db.execute<{ ok: boolean }>(
    sql`select public.gf_b_operator_enrol(${target.id}, ${passwordHash}, ${bearerHash(token)}, ${reason}) as ok`,
  );
  const rows = (Array.isArray(result) ? result : (result as { rows: { ok: boolean }[] }).rows) as { ok: boolean }[];
  if (rows[0]?.ok !== true) {
    // Процедура отвечает одним false на все причины - различать их незачем и нечем.
    throw new Error('процедура отказала: учётка не активна, у неё нет входа по паролю или очередь контекстов полна');
  }
  return { userId: target.id, token };
}
