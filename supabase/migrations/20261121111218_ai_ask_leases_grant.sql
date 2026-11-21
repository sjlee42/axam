-- ai_ask_leases에 서버 열쇠(service_role) 권한을 준다.
-- init_schema가 새 표의 기본 권한을 막아 두어(alter default privileges ... revoke) 표마다 따로 줘야 하는데,
-- ai_ask_lease 마이그레이션에서 빠졌다. begin_ai_ask는 security invoker라 부르는 쪽(service_role)이 이 표를
-- 읽고 쓸 수 있어야 하고, 서버는 질문이 끝나면 임대 줄을 지운다(ask-repo endAsk). 학생·교수 로그인 역할에는 주지 않는다.
grant select, insert, update, delete on table public.ai_ask_leases to service_role;
