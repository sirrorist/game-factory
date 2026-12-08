import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FirstScreen } from '@/components/first-screen.tsx';
import { buttonVariants } from '@/components/ui/button.tsx';
import { hubAuth } from '@/lib/auth.ts';
import { authActionsEnabled } from '@/lib/auth-modes.ts';
import { currentUser } from '@/lib/session.ts';
import { t } from '@/i18n/index.ts';
import { LoginForm } from './login-form.tsx';

export const metadata: Metadata = { title: 'Вход' };
export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  if (await currentUser()) redirect('/account');
  return (
    <FirstScreen>
      <div className="gf-login-page">
        <header className="gf-login-heading">
          <h1 className="font-display text-3xl font-bold tracking-tight">{t.auth.loginTitle}</h1>
          <p className="text-muted-foreground">
            {t.auth.loginLead}
          </p>
          <p className="gf-login-note text-muted-foreground">
            {t.auth.loginNote}
          </p>
        </header>
        {hubAuth() ? <LoginForm resetLink={authActionsEnabled()} /> : (
          <div className="gf-login-unavailable">
            <p className="text-muted-foreground" role="status">{t.auth.loginUnavailable}</p>
            <Link href="/" className={buttonVariants({ variant: 'outline' })}>{t.auth.toCatalog}</Link>
          </div>
        )}
      </div>
    </FirstScreen>
  );
}
