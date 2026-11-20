-- 답안 칸 하나의 하이라이트를 한 번에 적기 (구현순서 C-5 6, FRD 9절 "답안지 하이라이트"). 시험 뒤 일괄 처리(scripts/after_exam.ts)가 부른다.
--
-- 왜 표가 하나 더 있나 (highlight_runs)
--   * 하이라이트가 하나도 없는 답안 칸(관련 문장도, 옮긴 문장도 없음)과 아직 만들지 않은 답안 칸이 highlights만으로는 구분되지 않는다.
--     FRD 8절: 생성이 실패하면 교수 화면에 "아직 만들어지지 않음"을 보이고 다시 돌린다. 일괄 처리도 끝난 칸을 건너뛰어야 한다.
--   * 그래서 "이 칸의 하이라이트를 다 만들었다"를 칸마다 한 줄로 남긴다. 다시 만들면 시각만 바뀐다.
--
-- 규칙 (save_answer_highlights)
--   * 답안 칸과 응시 줄을 잠그고(for update) 한다. 같은 칸을 두 번 동시에 돌려도 한쪽이 끝난 뒤에 다른 쪽이 통째로 바꾼다.
--     채점 기록(work_sessions)을 넣는 쪽은 응시 줄을 외래 키로 잡으므로(key share), 확인과 적기 사이에 답안지가 열리지 않는다.
--   * 응시가 완료여야 한다 (답안이 더 바뀌지 않는다).
--   * 그 응시의 답안지를 연 적이 있으면(채점 기록) 또는 점수가 있으면 처음 쓰기도 다시 쓰기도 안 된다.
--     하이라이트 켬·끔 비교와 확신 전·후를 재므로, 교수가 본 뒤에 근거가 생기거나 바뀌면 측정이 섞인다.
--     일괄 처리는 채점 전에 끝낸다 (구현순서 합류 지점 4).
--   * 기준 관련: 문장은 그 칸의 답안 문장(확인 답변 문장 제외), 기준 항목은 그 칸 소문항의 항목이어야 한다.
--   * AI 옮김: 문장은 그 칸의 답안 문장, AI 대화는 그 칸에서 시험 AI가 답한(answered) 대화여야 한다.
--   * 그 칸의 하이라이트를 지우고 새로 적고, highlight_runs에 남긴다. 다 되거나 하나도 안 된다.

create table public.highlight_runs (
  answer_id bigint primary key references public.answers (id),
  created_at timestamptz not null default now()
);
alter table public.highlight_runs enable row level security;
grant select, insert, update, delete on table public.highlight_runs to service_role;
grant select on table public.highlight_runs to authenticated;
create policy highlight_runs_select_own on public.highlight_runs
  for select to authenticated
  using (answer_id in (select id from public.answers));

-- p_rubric: [{"sentence_id": 1, "rubric_item_id": 2}, ...], p_copies: [{"sentence_id": 1, "ai_turn_id": 3}, ...]
create function public.save_answer_highlights(p_answer_id bigint, p_rubric jsonb, p_copies jsonb) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_status public.attempt_status;
  v_sub bigint;
begin
  select a.status, w.subquestion_id into v_status, v_sub
    from public.answers w join public.attempts a on a.id = w.attempt_id
   where w.id = p_answer_id
     for update of w, a;
  if not found then
    raise exception 'save_answer_highlights: answer % not found', p_answer_id;
  end if;
  if v_status <> 'completed' then
    raise exception 'save_answer_highlights: attempt is %, not completed', v_status;
  end if;
  if exists (
    select 1 from public.work_sessions ws join public.answers w on w.attempt_id = ws.attempt_id
     where w.id = p_answer_id and ws.stage = 'grading'
  ) or exists (
    select 1 from public.scores sc join public.answers w on w.id = sc.answer_id
     where w.attempt_id = (select attempt_id from public.answers where id = p_answer_id)
  ) then
    raise exception 'save_answer_highlights: grading has started';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(coalesce(p_rubric, '[]')) as r (sentence_id bigint, rubric_item_id bigint)
      left join public.sentences s on s.id = r.sentence_id and s.answer_id = p_answer_id and not s.is_followup
      left join public.rubric_items i on i.id = r.rubric_item_id and i.subquestion_id = v_sub
     where s.id is null or i.id is null
  ) then
    raise exception 'save_answer_highlights: rubric highlight outside answer %', p_answer_id;
  end if;
  if exists (
    select 1 from jsonb_to_recordset(coalesce(p_copies, '[]')) as c (sentence_id bigint, ai_turn_id bigint)
      left join public.sentences s on s.id = c.sentence_id and s.answer_id = p_answer_id and not s.is_followup
      left join public.ai_turns t on t.id = c.ai_turn_id and t.answer_id = p_answer_id and t.outcome = 'answered'
     where s.id is null or t.id is null
  ) then
    raise exception 'save_answer_highlights: copy highlight outside answer %', p_answer_id;
  end if;

  delete from public.highlights h using public.sentences s where s.id = h.sentence_id and s.answer_id = p_answer_id;
  insert into public.highlights (sentence_id, rubric_item_id)
    select distinct r.sentence_id, r.rubric_item_id from jsonb_to_recordset(coalesce(p_rubric, '[]')) as r (sentence_id bigint, rubric_item_id bigint);
  insert into public.highlights (sentence_id, ai_turn_id)
    select distinct c.sentence_id, c.ai_turn_id from jsonb_to_recordset(coalesce(p_copies, '[]')) as c (sentence_id bigint, ai_turn_id bigint);
  insert into public.highlight_runs (answer_id) values (p_answer_id)
    on conflict (answer_id) do update set created_at = now();
end;
$$;

revoke execute on function public.save_answer_highlights(bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_answer_highlights(bigint, jsonb, jsonb) to service_role;
