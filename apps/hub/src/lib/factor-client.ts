// Клиентская логика входа и второго фактора поверх /api/account/security/[action] (B, D-066, D-071).
// Чистые функции: fetch и CSRF подставляются, поэтому проверяются без браузера. Тексты - из i18n;
// причина отказа входа не раскрывается: неверный пароль и неизвестная почта дают один и тот же ответ.
import { t } from '../i18n/index.ts';
import { CSRF_COOKIE, CSRF_HEADER } from './csrf-names.ts';

export interface FactorReply { status: number; code?: string; retryAfter?: number; secret?: string; email?: string; codes?: string[]; warning?: string }
export type FactorCall = (action: string, body: Record<string, string>) => Promise<FactorReply>;

export function csrfFromCookie(cookie: string): string {
  const hit = cookie.split(';').map(s => s.trim()).find(s => s.startsWith(CSRF_COOKIE + '='));
  return hit ? decodeURIComponent(hit.slice(CSRF_COOKIE.length + 1)) : '';
}

/** Вызов действия B из браузера; сетевой сбой - status 0. */
export function browserFactorCall(fetchImpl: typeof fetch = fetch, cookie: () => string = () => document.cookie): FactorCall {
  return async (action, body) => {
    try {
      const response = await fetchImpl(`/api/account/security/${action}`, {
        method: 'POST', cache: 'no-store',
        headers: { 'content-type': 'application/json', [CSRF_HEADER]: csrfFromCookie(cookie()) },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({})) as Omit<FactorReply, 'status'>;
      return { ...data, status: response.status };
    } catch { return { status: 0 }; }
  };
}

/** Один текст на неверные данные, лимит, недоступность и сеть; "неверно" - всегда одна фраза. */
export function failureText(reply: FactorReply, invalid: string = t.auth.errorInvalid): string {
  if (reply.status === 429 && reply.code === 'account_limited') {
    const minutes = Math.max(1, Math.ceil((typeof reply.retryAfter === 'number' && reply.retryAfter > 0 ? reply.retryAfter : 60) / 60));
    return t.auth.errorAccountLimited.replace('{n}', String(minutes));
  }
  if (reply.status === 429) return t.auth.errorLimited;
  if (reply.status === 503) return t.auth.errorUnavailable;
  if (reply.status === 0) return t.auth.errorNetwork;
  return invalid;
}

/**
 * Действия панели /account требуют свежего входа (gf_b_fresh): отказ 401 - почти всегда истёкшая
 * свежесть или сессия, поэтому текст - "войдите заново", а не общая неудача.
 */
export function panelFailureText(reply: FactorReply): string {
  return reply.status === 401 ? t.totp.freshExpired : failureText(reply, t.totp.setupFailed);
}

export type LoginStep = { kind: 'done' } | { kind: 'totp' } | { kind: 'error'; message: string };

/** Первый шаг для всех: тому, кому фактор не обязателен, сессию выдаёт этот же ответ. */
export async function submitPassword(call: FactorCall, email: string, password: string): Promise<LoginStep> {
  const reply = await call('password', { email, password });
  if (reply.status === 200 && reply.code === 'totp_required') return { kind: 'totp' };
  if (reply.status === 200 && reply.code === 'ok') return { kind: 'done' };
  return { kind: 'error', message: failureText(reply) };
}

export async function submitTotp(call: FactorCall, code: string): Promise<LoginStep> {
  const reply = await call('totp', { code: code.replace(/\s+/g, '') });
  if (reply.status === 200 && reply.code === 'ok') return { kind: 'done' };
  // Контекст входа живёт пять минут и тратит попытку: после отказа - снова пароль (пользователь решает).
  return { kind: 'error', message: failureText(reply, t.auth.totpExpired) };
}

/** Код восстановления -> куки включения: дальше та же настройка TOTP, что и в /account, но с новым паролем. */
export async function submitBackup(call: FactorCall, email: string, code: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const start = await call('backup-start', {});
  if (start.status !== 200) return { ok: false, message: failureText(start, t.auth.recoverFailed) };
  const reply = await call('recover', { email, code: code.trim() });
  return reply.status === 200 && reply.code === 'ok' ? { ok: true } : { ok: false, message: failureText(reply, t.auth.recoverFailed) };
}

/** Токен оператора (operator-enrol) -> кука включения; отказ один и тот же для неверного, истёкшего и погашенного. */
export async function submitEnrolToken(call: FactorCall, token: string): Promise<{ ok: true; email: string } | { ok: false; message: string }> {
  const reply = await call('exchange', { token: token.replace(/\s+/g, '') });
  // Почту отдаёт сервер (для подписи otpauth); без неё ответ считается отказом.
  return reply.status === 200 && reply.code === 'ok' && typeof reply.email === 'string'
    ? { ok: true, email: reply.email } : { ok: false, message: failureText(reply, t.auth.tokenFailed) };
}

/** Секрет нового TOTP для текущей куки включения (setup или recover). */
export async function loadPending(call: FactorCall): Promise<string | null> {
  const reply = await call('totp-pending', {});
  return reply.status === 200 && typeof reply.secret === 'string' ? reply.secret : null;
}

export type CompleteResult = { ok: true; codes: string[] } | { ok: false; message: string };
export async function completeTotp(call: FactorCall, code: string, newPassword?: string): Promise<CompleteResult> {
  const reply = await call('totp-complete', { code: code.replace(/\s+/g, ''), ...(newPassword === undefined ? {} : { newPassword }) });
  if (reply.status === 200 && Array.isArray(reply.codes)) return { ok: true, codes: reply.codes };
  return { ok: false, message: failureText(reply, t.totp.failed) };
}

/** Ссылка otpauth для приложения с кодами; значения кодируются, issuer - один и в пути, и в параметре. */
export function otpauthUri(email: string, secret: string, issuer = 'Game Factory'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}`;
}
