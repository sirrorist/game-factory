// Никаких ключей/подключений при сборке или в Edge; включение только закрытого стенда A.
import { authModesWarning, mailDispatcherEnabled } from './lib/auth-modes.ts';

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return;
  const warning = authModesWarning();
  if (warning) console.warn(warning);
  if (mailDispatcherEnabled()) {
    const { startAuthMailDispatcher } = await import('./lib/auth-actions-runtime.ts');
    startAuthMailDispatcher();
  }
}
