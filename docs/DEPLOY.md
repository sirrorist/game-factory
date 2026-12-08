# Домены, CI/CD и выкладка на прод

> Как устроено. Почему так - D-033…D-038, D-051; исходное задание - [`specs/deploy-vps.md`](specs/deploy-vps.md)
> (выполнено); работа руками - [OPERATIONS.md](OPERATIONS.md).

## Домены

| Имя | Назначение | Запись |
|---|---|---|
| `games.youranus.ru` | хаб | A → `2.26.198.231` (веб-адрес, D-036) |
| `play.youranus.ru` | служебный хост игр: архивы, обложки | A → `2.26.198.231` |
| `*.play.youranus.ru` | игры, `<id>.play.youranus.ru` | A → `2.26.198.231` |

Записи заводит владелец через API DNS-провайдера (как - в приватной базе инфраструктуры).
AAAA не заводится.

- `*-play.youranus.ru` невозможен (П-004); `*.play.youranus.ru` - правильная форма.
- Wildcard-запись **не покрывает** сам `play.youranus.ru` - для него нужна отдельная запись.
- Wildcard резолвит любые имена, поэтому сервер игр обязан отвечать 404 на неизвестный
  id - так и сделано (`server.test.ts`).
- Перед открытием платформы - отдельный регистрируемый домен для игр (D-010).

## Сертификаты

- Let's Encrypt, **бесплатно**. Wildcard `*.play.youranus.ru` выдаётся только через
  DNS-01 (TXT-запись `_acme-challenge.play.youranus.ru`).
- Сертификат живёт 90 дней, поэтому нужен API DNS-провайдера: Traefik (через lego)
  сам создаёт TXT-запись и продлевает. Поддерживаются, среди прочих, Cloudflare,
  REG.RU, Selectel, Yandex Cloud DNS.
- ✅ API у DNS-провайдера есть, в Traefik владельца заведён резолвер `dns01`. Роутер
  `gf-play` просит у него только `*.play.youranus.ru` (`play.youranus.ru` покрыт
  действующим `*.youranus.ru`); первый выпуск - около часа (П-037). `games.youranus.ru` -
  обычный HTTP-01 (резолвер `letsencrypt`).
- Токен API DNS - секрет: в репозиторий и в командную строку не попадает (правило кита).

## CI (GitHub Actions)

`.github/workflows/ci.yml`, на пуш в `dev` и `main` и на PR (публикация в прод - только с `main`, D-042):

Задача `check`:

1. `pnpm install --frozen-lockfile` - lockfile обязателен
2. `pnpm typecheck` → `pnpm test` → `pnpm test:db` → `pnpm games:build` → `gf check-prod`
   (та же `version`, что на проде, - то же содержимое, D-044) → `pnpm games:export` →
   `pnpm hub:build`
3. Chromium → `pnpm test:e2e` (эталонный хаб, настоящий хаб, офлайн через `file://`)
4. Офлайн-архивы игр - артефакт `offline-games` на 14 дней

CI не запускается на коммиты, где правлена только документация (D-031); вручную - кнопкой
Run workflow (П-038).

Workflow `docker.yml` - только при изменении `Dockerfile`, compose-файлов, `deploy/`,
`packages/db/`, lockfile и вручную (D-031). Образы собираются, но не публикуются; кроме того:

- `deploy/compose.prod.yml` разбирается (`config`);
- образ `games` публикует игры в том, а повторный запуск в тот же том говорит "без изменений";
- `db` поднимается ровно по `compose.prod.yml`, миграции проходят дважды, таблицы на месте;
- зонд сети: `migrate` видит базу, `play` - нет ни по имени, ни по адресу.

Права workflow - `contents: read`. Dependabot - раз в месяц, в ветку `dev`: npm (минорные и
патчи пачкой), Actions, образ базы в `deploy/` (по digest); мажор Postgres не предлагается -
это решение, а не PR (D-051).

## CD - как устроено (D-034…D-038, D-051)

Руками с этим работать - [OPERATIONS.md](OPERATIONS.md). Здесь - устройство.

1. **Образы.** `publish.yml` по зелёному `CI` на `main` собирает цели `hub`, `play`, `games`,
   `migrate` (`linux/amd64`, VPS-1 - x86_64) и кладёт в GHCR с тегами `<sha>` и `main`. Права
   `packages: write` - только у этого workflow. Пакеты GHCR публичные: токен на сервере не нужен.
   База - `postgres:17-alpine`, закреплённая digest'ом в `compose.prod.yml`.
2. **Игры собираются в CI**, в образ `games` (D-034). На сервере одноразовый контейнер
   только публикует их в постоянный том `gf-data` (`gf build --prebuilt && gf export`):
   ни pnpm, ни Vite на VPS-1 нет, а неизменяемость версий проверяется тем же кодом.
3. **Доставка - таймер на VPS-1** (вариант А спецификации): `gf-update.timer` раз в 5 минут
   тянет образы. Если сменились: `games` → `db` → дамп базы в `/var/backups/game-factory`
   (через `.part`, последние 10, П-046) → `migrate` → `up -d db play hub`. Упал любой шаг -
   выкладка стоит, работают прежние образы. В GitHub нет ключей от сервера, входящих
   соединений нет.
4. **Прод-конфиг - копии root** в `/etc/docker/containers/game-factory/` и
   `/usr/local/sbin/gf-update` (D-035), а не файлы рабочей копии.
5. **Traefik** владельца (provider docker): маршруты - метками в
   `deploy/compose.prod.yml`, общая с ним сеть - `gf-edge` (D-038). База - в своей сети
   `gf-db`, где только `db`, `migrate` и хаб (D-051). Портов наружу у контейнеров нет.
6. **Откат** - `GF_IMAGE_TAG=<sha>` в `.env` и `gf-update --force`; он же заморозка.
   Миграции только расширяющие (D-051), поэтому прежний хаб работает на новой схеме.

Все команды для VPS готовит агент блоками (машина, пользователь, оболочка; откат -
отдельным блоком), выполняет владелец - правило кита про чужие машины.

## Закрытый B (ветка `auth`): выкат на прод - порядок для владельца

Только после слияния `auth` -> `dev` и зелёного CI; блоки - VPS-0 (hostname `vps0`; VPS-1 снесён), `root`, bash. Каждый изменяющий блок - в `( ... )`
и начинается со сверки хоста и пользователя: не та машина - блок останавливается до первой команды. Образы хаба и
`migrate` с кодом B без новых секретов не стартуют (compose не найдёт файлы), поэтому секреты
- **до** обновления root-копии. Значения не выводятся и не вводятся в командную строку.

1. **Секреты** (`cd /etc/docker/containers/game-factory`, существующие файлы не трогать):

   ```bash
   (
     [ "$(hostname -s)" = vps0 ] && [ "$(id -un)" = root ] || { echo 'СТОП: не та машина'; exit 1; }
     set -euo pipefail; umask 077; cd /etc/docker/containers/game-factory
     for f in db_auth_password auth_factor_key auth_mail_key; do
       [[ ! -e secrets/$f ]] || { echo "secrets/$f уже есть" >&2; exit 1; }
     done
     openssl rand -base64 36 | tr -d '\n' > secrets/db_auth_password   # 48 символов base64
     openssl rand 32 > secrets/auth_factor_key                          # ровно 32 байта
     openssl rand 32 > secrets/auth_mail_key                            # ровно 32 байта, другой
     chmod 0644 secrets/db_auth_password secrets/auth_factor_key secrets/auth_mail_key
     wc -c secrets/db_auth_password secrets/auth_factor_key secrets/auth_mail_key  # 48 / 32 / 32
   )
   ```

   `auth_factor_key` и `auth_mail_key` - сырые байты (не hex): код читает файл как есть и требует
   ровно 32 байта, разные между собой и с `auth_secret`. Они же в бэкапе секретов: без
   `auth_factor_key` TOTP не расшифровать, без `auth_mail_key` - письма в очереди.
2. **Файлы:** новая root-копия `compose.prod.yml` -> `compose.yml` (копия предыдущей - рядом как
   `compose.yml.prev`). Почта - отдельно, по [HUB-MAIL-DEPLOYMENT.md](HUB-MAIL-DEPLOYMENT.md)
   (`mail_service_secret`, `resend_api_key`, образ шлюза, сети); до неё письма остаются выключены.
3. **Режим в `.env`:** по умолчанию письма выключены - ничего не добавлять. Включение - строки из
   [`deploy/auth.env.example`](../deploy/auth.env.example): `GF_AUTH_ACTIONS_ENABLED=on` и
   `GF_AUTH_MAIL_DISPATCHER=on` (D-074; прежнее `closed-test` код тоже принимает). Диспетчер - только
   вместе с `compose.mail.yml`, иначе хаб не стартует. Действия включены, а диспетчер нет - хаб
   пишет в журнал предупреждение: письма принимаются, но не уходят.
4. **Дамп базы - до `migrate`.** Отдельный блок: это точка возврата для отката шага 6. Пишем во
   временное имя `.part` и переименовываем после успеха (П-046: оборванный дамп не должен стоять
   под рабочим именем), каталог и шаблон имени - как в `deploy/update.sh` (D-047):

   ```bash
   (
     [ "$(hostname -s)" = vps0 ] && [ "$(id -un)" = root ] || { echo 'СТОП: не та машина'; exit 1; }
     set -euo pipefail; umask 077; cd /etc/docker/containers/game-factory
     d=/var/backups/game-factory; install -d -m 0700 "$d"
     f="$d/pre-migrate-$(date +%Y%m%d-%H%M%S).sql.gz"
     docker compose up -d --wait db
     docker compose exec -T db pg_dump -U gf -d gf | gzip > "$f.part"
     gzip -t "$f.part"
     mv "$f.part" "$f"
     ls -l "$f"   # размер не нулевой; имя запомнить - откат восстанавливает его
   )
   ```

   Дамп не снялся - дальше не идти. Затем **выкат:** `gf-update --force` (он гонит `migrate` - роль
   `gf_auth` получит пароль - и `up -d`; перед `migrate` он снимет ещё один дамп, это не мешает).
   Вручную - блоком:

   ```bash
   (
     [ "$(hostname -s)" = vps0 ] && [ "$(id -un)" = root ] || { echo 'СТОП: не та машина'; exit 1; }
     set -euo pipefail; cd /etc/docker/containers/game-factory
     docker compose up -d db && docker compose run --rm migrate && docker compose up -d hub play
   )
   ```

   В выводе `migrate` - строка "ограниченная роль auth готова".
5. **Первый owner:** `create-owner` - **только если владельца в базе ещё нет**; если учётка есть, сразу `operator-enrol`
   (OPERATIONS.md, "Закрытый B"). Проверка:
   вход owner паролем + TOTP на `/login`; `/account` показывает коды восстановления один раз. При
   включённой почте - сброс пароля со страницы входа: письмо приходит от noreply@auth.youranus.ru,
   ссылка открывается; в журнале хаба нет значений токенов.
6. **Откат:** `GF_IMAGE_TAG=<предыдущий sha>` в `.env`, `compose.yml.prev` -> `compose.yml`,
   `gf-update --force`. Секреты не удалять. Только почта: убрать строки `on` из `.env`, `up -d hub`.
   Пускает ли прежний хаб на схему после 0004 - **проверено чтением кода, на живой базе не гонялось
   (предположение)**: 0004 не меняет колонки `user`, `session`, `account`; заменяет только триггер
   `gf_guard_session_access` (срок сессии не дальше 30 дней от входа, истёкшую не продлить) и добавляет
   схему `auth_private` с процедурами. Прежний хаб выдаёт сессии на 7 дней - под потолок не попадает, поэтому
   вход должен работать. **Цена отката**: прежний хаб не знает про второй фактор - owner и admin войдут одним
   паролем, TOTP и backup-коды в базе останутся, но не спрашиваются. Если нужен откат без этой дыры
   (или прежний хаб на новой схеме не пустил) - откат = восстановление дампа базы, снятого перед шагом 4
   (`migrate`), вместе с образом хаба; дампа нет - снять до выката (ночной бэкап D-047 потеряет сутки данных).

Страховка: `tools/deploy.test.ts` сверяет, что каждая `GF_*_FILE`, которую читает код хаба и
`migrate`, есть в `compose.prod.yml` с секретом.
