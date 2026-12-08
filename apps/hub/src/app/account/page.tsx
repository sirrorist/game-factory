import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { FirstScreen } from '@/components/first-screen.tsx';
import { t } from '@/i18n/index.ts';
import { authActionsEnabled } from '@/lib/auth-modes.ts';
import { factorStatus } from '@/lib/factor-status.ts';
import { currentUser } from '@/lib/session.ts';
import { PasskeyPanel } from './passkey-panel.tsx';
import { PasswordHelp } from './password-help.tsx';
import { TotpPanel } from './totp-panel.tsx';

export const metadata: Metadata = { title: 'Учётная запись' };
export const dynamic = 'force-dynamic';

export default async function AccountPage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  const mail = authActionsEnabled();
  const factor = await factorStatus(user.email);
  return (
    <FirstScreen anchor>
      <div className="gf-account-page">
        <header className="gf-account-profile" data-first-screen-anchor>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Учётная запись</p>
          <h1 className="font-display text-3xl font-bold tracking-tight">{user.name}</h1>
          <p className="text-muted-foreground" data-testid="account-email">{user.email}</p>
          {mail && !user.emailVerified ? (
            <p className="text-muted-foreground" data-testid="email-unverified">{t.mail.unverified} <a href="/account/verify-email">{t.mail.verifyNow}</a></p>
          ) : null}
        </header>
        {factor ? <TotpPanel email={user.email} enabled={factor.enabled} required={!['user', 'developer'].includes(user.role)} /> : null}
        <PasskeyPanel />
        <PasswordHelp>
          {mail && ['user', 'developer'].includes(user.role) && !factor?.enabled ? (
            <p>{t.mail.passwordHelp} <a href="/account/reset-password">{t.mail.passwordHelpLink}</a></p>
          ) : mail && factor?.enabled ? (
            <p>{t.mail.passwordHelpFactor}</p>
          ) : (
            <p>{t.mail.passwordHelpOwner}</p>
          )}
        </PasswordHelp>
      </div>
    </FirstScreen>
  );
}
