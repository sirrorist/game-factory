// Режимы писем хаба из переменных окружения (D-074): `on` - основное значение, `closed-test` -
// прежнее, принимается для совместимости с закрытым стендом. Всё прочее (пусто, off) - выключено.
type Env = Readonly<Record<string, string | undefined>>;

const isOn = (value: string | undefined): boolean => value === 'on' || value === 'closed-test';

/** Страницы и API подтверждения почты и сброса пароля. */
export const authActionsEnabled = (env: Env = process.env): boolean => isOn(env.GF_AUTH_ACTIONS_ENABLED);

/** Фоновая отправка писем из очереди; без включённых действий не работает. */
export const mailDispatcherEnabled = (env: Env = process.env): boolean =>
  authActionsEnabled(env) && isOn(env.GF_AUTH_MAIL_DISPATCHER);

/**
 * Предупреждение для журнала старта: действия включены, а диспетчера нет - письма копятся в очереди
 * и не уходят. Только имена переменных, значений нет.
 */
export function authModesWarning(env: Env = process.env): string | null {
  if (authActionsEnabled(env) && !isOn(env.GF_AUTH_MAIL_DISPATCHER)) {
    return 'gf-auth: GF_AUTH_ACTIONS_ENABLED включён, а GF_AUTH_MAIL_DISPATCHER нет - письма принимаются, но не отправляются';
  }
  return null;
}
