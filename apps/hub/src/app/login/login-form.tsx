'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { Icon } from '@/components/icons.tsx';
import { Button } from '@/components/ui/button.tsx';
import { TotpEnrolment } from '@/components/totp-enrolment.tsx';
import { t } from '@/i18n/index.ts';
import { authClient } from '@/lib/auth-client.ts';
import { browserFactorCall, submitBackup, submitEnrolToken, submitPassword, submitTotp } from '@/lib/factor-client.ts';

type Step = 'password' | 'totp' | 'backup' | 'recover' | 'token' | 'enrol';

/**
 * Вход для всех идёт через B: пароль, затем код приложения - если фактор обязателен или включён.
 * Тому, кому фактор не нужен, тот же первый ответ выдаёт сессию: второй ветки кода нет.
 * Восстановление: код восстановления -> новый секрет TOTP и новый пароль (D-066, D-071).
 */
export function LoginForm({ resetLink = false }: { resetLink?: boolean }) {
  const router = useRouter();
  const call = useRef(browserFactorCall()).current;
  const [step, setStep] = useState<Step>('password');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recoverEmail, setRecoverEmail] = useState('');
  const [enrolEmail, setEnrolEmail] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const done = (): void => { router.push('/account'); router.refresh(); };
  const go = (next: Step): void => { setStep(next); setError(null); };

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;
    setBusy(true); setError(null);
    try { await action(); } finally { setBusy(false); }
  }

  const onPassword = (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    return run(async () => {
      const r = await submitPassword(call, String(form.get('email')), String(form.get('password')));
      if (r.kind === 'done') done(); else if (r.kind === 'totp') go('totp'); else setError(r.message);
    });
  };
  const onTotp = (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    return run(async () => {
      const r = await submitTotp(call, String(form.get('code')));
      if (r.kind === 'done') { done(); return; }
      // Неверный код тратит контекст входа: после отказа - снова пароль, а лимит и сбой оставляют шаг как есть.
      if (r.kind === 'error') { if (r.message === t.auth.totpExpired) setStep('password'); setError(r.message); }
    });
  };
  const onBackup = (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    return run(async () => {
      const email = String(form.get('email'));
      const r = await submitBackup(call, email, String(form.get('code')));
      if (r.ok) { setRecoverEmail(email); go('recover'); } else setError(r.message);
    });
  };

  // Токен оператора - в поле, не в адресе: URL остаётся в истории и журналах. Почта нужна только для подписи в приложении.
  const onToken = (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    return run(async () => {
      const email = String(form.get('email')).trim().toLowerCase();
      const r = await submitEnrolToken(call, String(form.get('token')));
      if (r.ok) { setEnrolEmail(email); go('enrol'); } else setError(r.message);
    });
  };

  async function withPasskey(): Promise<void> {
    await run(async () => {
      const r = await authClient.signIn.passkey();
      if (r?.error) setError(t.auth.passkeyFailed); else done();
    });
  }

  const message = error ? <p className="gf-form__error gf-login-message" role="alert" data-testid="login-error">{error}</p> : null;

  if (step === 'recover') {
    return (
      <div className="gf-login-controls">
        <TotpEnrolment email={recoverEmail} withPassword onDone={() => { setNotice(t.auth.recoverDone); go('password'); }} />
      </div>
    );
  }
  if (step === 'enrol') {
    return (
      <div className="gf-login-controls">
        <TotpEnrolment email={enrolEmail} withPassword={false} onDone={() => { setNotice(t.auth.enrolDone); go('password'); }} />
      </div>
    );
  }
  if (step === 'token') {
    return (
      <div className="gf-login-controls">
        <form className="gf-form gf-login-form" onSubmit={e => void onToken(e)} data-testid="token-form">
          <p className="gf-login-message">{t.auth.tokenLead}</p>
          <label className="gf-field">
            <span>{t.auth.email}</span>
            <input className="gf-input" name="email" type="email" autoComplete="username" required />
          </label>
          <label className="gf-field">
            <span>{t.auth.token}</span>
            <input className="gf-input" name="token" type="password" autoComplete="off" spellCheck={false} required />
          </label>
          {message}
          <Button type="submit" disabled={busy}>{t.auth.tokenSubmit}</Button>
        </form>
        <Button variant="ghost" disabled={busy} onClick={() => go('password')}>{t.auth.backToPassword}</Button>
      </div>
    );
  }
  if (step === 'totp') {
    return (
      <div className="gf-login-controls">
        <form className="gf-form gf-login-form" onSubmit={e => void onTotp(e)} data-testid="totp-form">
          <p className="gf-login-message">{t.auth.totpHint}</p>
          <label className="gf-field">
            <span>{t.auth.totpCode}</span>
            <input className="gf-input" name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus />
          </label>
          {message}
          <Button type="submit" disabled={busy}>{t.auth.totpSubmit}</Button>
        </form>
        <Button variant="ghost" disabled={busy} onClick={() => go('backup')} data-testid="use-backup">{t.auth.useBackup}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => go('password')}>{t.auth.backToPassword}</Button>
      </div>
    );
  }
  if (step === 'backup') {
    return (
      <div className="gf-login-controls">
        <form className="gf-form gf-login-form" onSubmit={e => void onBackup(e)} data-testid="backup-form">
          <p className="gf-login-message">{t.auth.recoverLead}</p>
          <label className="gf-field">
            <span>{t.auth.email}</span>
            <input className="gf-input" name="email" type="email" autoComplete="username" required />
          </label>
          <label className="gf-field">
            <span>{t.auth.backupCode}</span>
            <input className="gf-input" name="code" autoComplete="off" required />
          </label>
          {message}
          <Button type="submit" disabled={busy}>{t.auth.recoverSubmit}</Button>
        </form>
        <Button variant="ghost" disabled={busy} onClick={() => go('password')}>{t.auth.backToPassword}</Button>
      </div>
    );
  }
  return (
    <div className="gf-login-controls">
      <form className="gf-form gf-login-form" onSubmit={e => void onPassword(e)} data-testid="login-form">
        <label className="gf-field">
          <span>{t.auth.email}</span>
          <input className="gf-input" name="email" type="email" autoComplete="username webauthn" required />
        </label>
        <label className="gf-field">
          <span>{t.auth.password}</span>
          <input className="gf-input" name="password" type="password" autoComplete="current-password" required />
        </label>
        {notice && !error ? <p className="gf-login-message" role="status" data-testid="login-notice">{notice}</p> : null}
        {message}
        <Button type="submit" disabled={busy}>{t.auth.submitLogin}</Button>
      </form>
      <Button variant="ghost" disabled={busy} onClick={() => void withPasskey()}>
        <Icon name="user" />
        {t.auth.passkey}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={() => go('backup')} data-testid="open-backup">{t.auth.useBackup}</Button>
      <Button variant="ghost" disabled={busy} onClick={() => go('token')} data-testid="open-token">{t.auth.haveToken}</Button>
      {resetLink ? <a className="gf-login-note" href="/account/reset-password">{t.auth.forgot}</a> : null}
    </div>
  );
}
