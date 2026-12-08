'use client';
import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { t } from '@/i18n/index.ts';
import { CSRF_COOKIE, CSRF_HEADER } from '@/lib/csrf-names.ts';
import { useHydrated } from '@/lib/use-hydrated.ts';

export function AuthActionForm({ purpose, token, initialIntent }: { purpose: 'verify' | 'reset'; token?: string; initialIntent?: string }) {
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [received, setReceived] = useState(false);
  const intent = useRef(initialIntent);
  const hydrated = useHydrated(), locked = busy || !hydrated;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return;
    if (token === undefined && !intent.current) { setMessage(t.mail.reload); return; }
    const form = new FormData(e.currentTarget), consume = token !== undefined;
    const body = consume ? { token, ...(purpose === 'reset' ? { password: String(form.get('password')) } : {}) }
      : { email: String(form.get('email')), intent: intent.current };
    const csrf = document.cookie.split(';').map(s => s.trim()).find(s => s.startsWith(CSRF_COOKIE + '='))?.slice(CSRF_COOKIE.length + 1) ?? '';
    setBusy(true); setMessage('');
    try {
      const response = await fetch(`/api/account/${purpose === 'verify' ? 'email-confirmation' : 'password-reset'}/${consume ? 'consume' : 'request'}`, {
        method: 'POST', headers: { 'content-type': 'application/json', [CSRF_HEADER]: csrf }, body: JSON.stringify(body), cache: 'no-store',
      });
      const result = await response.json() as { code: string };
      if (response.ok) { setReceived(!consume); setMessage(consume ? (purpose === 'verify' ? t.mail.doneVerify : t.mail.doneReset) : t.mail.sent); }
      else setMessage(result.code === 'conflict' ? t.mail.conflict
        : response.status === 429 ? t.mail.limited : t.mail.invalid);
    } catch { setMessage(t.mail.network); }
    finally { setBusy(false); }
  }
  return <form className="gf-form" onSubmit={submit}>
    {token === undefined ? <label className="gf-field"><span>{t.auth.email}</span><input className="gf-input" name="email" type="email" required autoComplete="email"
 /></label> : null}
    {token !== undefined && purpose === 'reset' ? <label className="gf-field"><span>{t.auth.newPassword}</span>
      <input className="gf-input" name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" /></label> : null}
    <Button type="submit" disabled={locked}>{token === undefined ? (purpose === 'verify' ? t.mail.requestVerify : t.mail.requestReset) : purpose === 'verify' ? t.mail.confirmVerify : t.mail.saveNewPassword}</Button>
    {received ? <Button type="button" variant="ghost" disabled={locked} onClick={() => window.location.assign(window.location.pathname)}>{t.mail.newLink}</Button> : null}
    {message ? <p role="status" data-testid="mail-message">{message}</p> : null}
    <a href="/login">{t.mail.toLogin}</a>
  </form>;
}
