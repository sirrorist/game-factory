-- Отдельный исход при исчерпании бюджета выдачи контекстов входа. gf_b_password_context (0004) отказывает
-- булевым false и молча: шестой вход с ВЕРНЫМ паролем за 15 минут выглядел как неверный пароль.
-- Эта процедура только читает те же счётчики (5 на пользователя и цель, 20 на источник за 15 минут) и
-- говорит, сколько секунд ждать; пишет и считает по-прежнему gf_b_password_context. Неверные пароли и
-- неизвестные почты в эти счётчики не попадают: учётку чужими неверными паролями не запереть. Зовётся
-- только после проверки пароля, поэтому исчерпание видит лишь тот, кто пароль знает. Вызывает роль auth.
CREATE FUNCTION public.gf_b_issue_wait(uid text, purpose text, source_hash text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE now_ms bigint; keys text[]; budgets integer[] := ARRAY[5,20]; i integer; oldest bigint; wait_s integer := 0; row_hits jsonb;
BEGIN
  IF uid IS NULL OR purpose IS NULL OR purpose NOT IN ('login','reauth','password')
    OR source_hash IS NULL OR source_hash !~ '^[a-f0-9]{64}$' THEN RETURN 0; END IF;
  now_ms := floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  keys := ARRAY['issue:target:' || public.gf_b_hash(uid || ':' || purpose), 'issue:source:' || source_hash];
  FOR i IN 1..2 LOOP
    SELECT coalesce(jsonb_agg(value ORDER BY value::bigint), '[]'::jsonb) INTO row_hits
      FROM auth_private.counters ctr, jsonb_array_elements(ctr.hits) value
      WHERE ctr.key = keys[i] AND value::bigint > now_ms - 900000;
    IF jsonb_array_length(row_hits) >= budgets[i] THEN
      oldest := (row_hits->>0)::bigint;
      wait_s := greatest(wait_s, greatest(1, ceil((oldest + 900000 - now_ms) / 1000.0)::integer));
    END IF;
  END LOOP;
  RETURN wait_s;
END;
$$;
