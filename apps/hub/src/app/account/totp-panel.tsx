'use client';

import { useRef, useState } from 'react';
import { RecoveryCodes } from '@/components/recovery-codes.tsx';
import { TotpEnrolment } from '@/components/totp-enrolment.tsx';
import { Button } from '@/components/ui/button.tsx';
import { t } from '@/i18n/index.ts';
import { useHydrated } from '@/lib/use-hydrated.ts';
import { browserFactorCall, panelFailureText } from '@/lib/factor-client.ts';

/**
 * Второй фактор в /account: включить (QR + секрет, подтверждение кодом, коды один раз),
 * выпустить новые коды восстановления, отключить (кому не обязателен). Права проверяет сервер B;
 * здесь только показ. Включение и отключение закрывают сессии - дальше вход заново.
 */
export function TotpPanel({ email, enabled, required }: { email: string; enabled: boolean; required: boolean }) {
  const call = useRef(browserFactorCall()).current;
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const hydrated = useHydrated(), locked = busy || !hydrated;
  const relogin = (): void => { window.location.assign('/login'); };

  async function start(): Promise<void> {
    setBusy(true); setError(null);
    const r = await call('setup', {});
    setBusy(false);
    if (r.status === 200) setEnrolling(true); else setError(panelFailureText(r));
  }
  async function rotate(): Promise<void> {
    setBusy(true); setError(null);
    const r = await call('backup-rotate', {});
    setBusy(false);
    if (r.status === 200 && r.codes) setCodes(r.codes); else setError(panelFailureText(r));
  }
  async function disable(): Promise<void> {
    setBusy(true); setError(null);
    const r = await call('disable', {});
    setBusy(false);
    if (r.status === 200) relogin(); else setError(panelFailureText(r));
  }

  return (
    <section className="gf-totp-panel" aria-label={t.totp.title} data-first-screen-anchor data-testid="totp-panel">
      <h2 className="font-display text-xl font-semibold">{t.totp.title}</h2>
      <p className="text-muted-foreground" data-testid="totp-state">{enabled ? t.totp.stateOn : t.totp.stateOff}</p>
      {error ? <p className="gf-form__error" role="alert">{error}</p> : null}
      {enrolling ? (
        <TotpEnrolment email={email} withPassword={false} onDone={relogin} onCancel={() => setEnrolling(false)} />
      ) : (
        <div className="gf-row">
          {!enabled ? <Button size="sm" disabled={locked} onClick={() => void start()} data-testid="totp-enable">{t.totp.enable}</Button> : null}
          {enabled ? <Button size="sm" variant="outline" disabled={locked} onClick={() => void rotate()}>{t.totp.rotate}</Button> : null}
          {enabled && !required ? <Button size="sm" variant="ghost" disabled={locked} onClick={() => void disable()}>{t.totp.disable}</Button> : null}
        </div>
      )}
      {enabled && required ? <p className="text-muted-foreground">{t.totp.required}</p> : null}
      <RecoveryCodes codes={codes} onClose={() => setCodes(null)} />
    </section>
  );
}
