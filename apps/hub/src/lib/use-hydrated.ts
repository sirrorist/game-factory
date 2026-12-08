import { useSyncExternalStore } from 'react';

const subscribe = (): (() => void) => () => {};

/**
 * Ложь на сервере и при гидратации, истина - когда обработчики React уже навешены. Кнопки форм входа и
 * учётки держат `disabled` до этого: клик раньше гидратации пропал бы или отправил форму браузерным
 * GET (пароль в адресе). Заодно клик пользователя и e2e ждёт готовую кнопку, а не промахивается.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
