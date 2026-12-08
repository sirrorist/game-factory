'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QrCode } from '@/components/qr-code.tsx';
import { RecoveryCodes } from '@/components/recovery-codes.tsx';
import { Button } from '@/components/ui/button.tsx';
import { t } from '@/i18n/index.ts';
import { browserFactorCall, completeTotp, loadPending, otpauthUri } from '@/lib/factor-client.ts';

/**
 * Настройка TOTP: секрет (QR и ручной ввод), код-подтверждение, затем коды восстановления один раз.
 * Куку включения уже поставил `setup` (из /account) или `recover` (по коду восстановления);
 * при восстановлении форма требует ещё новый пароль (D-071). После подтверждения B закрывает сессии,
 * поэтому `onDone` ведёт ко входу.
 */
export function TotpEnrolment({ email, withPassword, onDone, onCancel }: {
  email: string; withPassword: boolean; onDone: () => void; onCancel?: () => void;
}) {
  const call = useRef(browserFactorCall()).current;
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void loadPending(call).then(s => { if (s) setSecret(s); else setError(t.totp.setupFailed); });
  }, [call]);

  async function submit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    const result = await completeTotp(call, String(form.get('code')), withPassword ? String(form.get('newPassword')) : undefined);
    setBusy(false);
    if (result.ok) setCodes(result.codes); else setError(result.message);
  }

  return (
    <form className="gf-form gf-totp-enrol" onSubmit={e => void submit(e)} data-testid="totp-enrol">
      {secret ? (
        <>
          <p>{t.totp.scan}</p>
          <QrCode text={otpauthUri(email, secret)} />
          <p className="text-muted-foreground">{t.totp.manual} <code data-testid="totp-secret">{secret}</code></p>
        </>
      ) : null}
      {withPassword ? (
        <label className="gf-field">
          <span>{t.auth.newPassword}</span>
          <input className="gf-input" name="newPassword" type="password" required minLength={12} maxLength={128} autoComplete="new-password" />
        </label>
      ) : null}
      <label className="gf-field">
        <span>{t.totp.code}</span>
        <input className="gf-input" name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9 ]{6,8}" />
      </label>
      {error ? <p className="gf-form__error" role="alert" data-testid="totp-error">{error}</p> : null}
      <div className="gf-row">
        <Button type="submit" disabled={busy || !secret}>{t.totp.confirm}</Button>
        {onCancel ? <Button type="button" variant="ghost" onClick={onCancel}>{t.totp.cancel}</Button> : null}
      </div>
      <RecoveryCodes codes={codes} onClose={() => { setCodes(null); onDone(); }} />
    </form>
  );
}
