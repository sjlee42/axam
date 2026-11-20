import { describe, expect, it } from "vitest";

import type { StudentSession } from "./session-core";
import { prepareTranslationCheckCore, replyTranslationChecksCore, TRANSLATION_MEMO_MAX, type CheckRow, type TranslationCheckRepo } from "./translation-check-core";

const session = (status: StudentSession["status"]): StudentSession => ({
  attemptId: 7,
  examId: 3,
  sessionNo: 1,
  pseudonym: "Z-01",
  status,
  language: "zh",
  startedAt: null,
  followupStartedAt: null,
  deadline: null,
});

const row = (sentenceId: number, replied = false): CheckRow => ({
  sentenceId,
  subquestionId: 2,
  isFollowup: false,
  position: sentenceId,
  original: `원문 ${sentenceId}`,
  backTranslation: `역번역 ${sentenceId}`,
  replied,
});

const fakeRepo = (initial: CheckRow[] = []) => {
  let rows = [...initial];
  const log = { replies: [] as unknown[], memoKo: [] as unknown[], status: [] as string[], missed: [] as boolean[] };
  const repo: TranslationCheckRepo = {
    checks: async () => rows,
    reply: async (rs) => {
      log.replies.push(...rs);
      rows = rows.map((r) => (rs.some((x) => x.sentenceId === r.sentenceId) ? { ...r, replied: true } : r));
    },
    setMemoKo: async (rs) => {
      log.memoKo.push(...rs);
    },
    changeStatus: async (_id, from, to) => {
      log.status.push(`${from}->${to}`);
      return true;
    },
    terms: async () => [{ source: "instrumentality", ko: "수단성" }],
    setMissed: async (_id, missed) => {
      log.missed.push(missed);
    },
  };
  return { repo, log, set: (r: CheckRow[]) => (rows = r) };
};

describe("prepareTranslationCheckCore", () => {
  const ok = async () => ({ failed: false });
  it("완료면 끝, 다른 단계면 거절", async () => {
    const { repo } = fakeRepo();
    expect(await prepareTranslationCheckCore(session("completed"), repo, ok)).toEqual({ ok: true, done: true });
    expect(await prepareTranslationCheckCore(session("followup"), repo, ok)).toEqual({ ok: false, reason: "wrong_stage" });
  });

  it("확인 줄이 없으면 준비를 돌리고, 그래도 없으면 완료로 넘긴다", async () => {
    const { repo, log } = fakeRepo();
    let prepared = 0;
    const prepare = async () => (prepared++, { failed: false });
    expect(await prepareTranslationCheckCore(session("translation_check"), repo, prepare)).toEqual({ ok: true, done: true });
    expect(prepared).toBe(1);
    expect(log.status).toEqual(["translation_check->completed"]);
    expect(log.missed).toEqual([]);
  });

  it("준비가 만든 줄 중 답하지 않은 것만 보여 준다", async () => {
    const f = fakeRepo();
    const view = await prepareTranslationCheckCore(session("translation_check"), f.repo, async () => (f.set([row(1, true), row(2)]), { failed: false }));
    expect(view).toEqual({
      ok: true,
      done: false,
      items: [{ sentenceId: 2, subquestionId: 2, isFollowup: false, position: 2, original: "원문 2", backTranslation: "역번역 2" }],
      terms: [{ source: "instrumentality", ko: "수단성" }],
    });
    expect(f.log.status).toHaveLength(0);
  });

  it("줄이 이미 있으면 준비를 다시 돌리지 않는다", async () => {
    const { repo } = fakeRepo([row(1)]);
    let prepared = 0;
    await prepareTranslationCheckCore(session("translation_check"), repo, async () => (prepared++, { failed: false }));
    expect(prepared).toBe(0);
  });

  it("처음 실패하면 [다시 시도]를 보이고 못 받음을 적는다. 재시도도 실패하고 줄이 없으면 못 받은 채 완료", async () => {
    const { repo, log } = fakeRepo();
    const fail = async () => ({ failed: true });
    expect(await prepareTranslationCheckCore(session("translation_check"), repo, fail)).toEqual({ ok: true, done: false, failed: true });
    expect(log.missed).toEqual([true]);
    expect(log.status).toEqual([]);
    expect(await prepareTranslationCheckCore(session("translation_check"), repo, fail, { retry: true })).toEqual({ ok: true, done: true, missed: true });
    expect(log.missed).toEqual([true, true]);
    expect(log.status).toEqual(["translation_check->completed"]);
  });

  it("일부 칸만 성공해 줄이 있어도 처음 실패면 [다시 시도]. 재시도가 다시 준비를 돌리고, 다 성공하면 못 받음을 지운다", async () => {
    const f = fakeRepo();
    let prepared = 0;
    const first = async () => (prepared++, f.set([row(1)]), { failed: true });
    expect(await prepareTranslationCheckCore(session("translation_check"), f.repo, first)).toEqual({ ok: true, done: false, failed: true });
    const second = async () => (prepared++, f.set([row(1), row(2)]), { failed: false });
    const view = await prepareTranslationCheckCore(session("translation_check"), f.repo, second, { retry: true });
    expect(prepared).toBe(2);
    expect(view).toMatchObject({ ok: true, done: false, items: [{ sentenceId: 1 }, { sentenceId: 2 }] });
    expect(view).not.toHaveProperty("missed");
    expect(f.log.missed).toEqual([true, false]);
  });

  it("재시도도 일부만 실패하면 있는 줄은 받되 못 받음을 남긴다", async () => {
    const f = fakeRepo();
    const partial = async () => (f.set([row(1)]), { failed: true });
    await prepareTranslationCheckCore(session("translation_check"), f.repo, partial);
    expect(await prepareTranslationCheckCore(session("translation_check"), f.repo, partial, { retry: true })).toMatchObject({
      ok: true,
      done: false,
      items: [{ sentenceId: 1 }],
      missed: true,
    });
    expect(f.log.missed).toEqual([true, true]);
    expect(f.log.status).toEqual([]);
  });
});

describe("replyTranslationChecksCore", () => {
  const none = async () => new Map<number, string>();

  it("보여 준 줄마다 하나씩 받아 적고, 메모를 옮겨 완료로 넘긴다", async () => {
    const { repo, log } = fakeRepo([row(1), row(2)]);
    const asked: unknown[] = [];
    const translate = async (memos: { sentenceId: number; memo: string }[]) => {
      asked.push(...memos);
      return new Map([[2, "뜻 메모"]]);
    };
    const input = [
      { sentenceId: 1, agrees: true },
      { sentenceId: 2, agrees: false, memo: "  I meant the cost  " },
    ];
    expect(await replyTranslationChecksCore(session("translation_check"), input, repo, translate)).toEqual({ ok: true });
    expect(log.replies).toEqual([
      { sentenceId: 1, agrees: true, memo: null },
      { sentenceId: 2, agrees: false, memo: "I meant the cost" },
    ]);
    expect(asked).toEqual([{ sentenceId: 2, memo: "I meant the cost" }]);
    expect(log.memoKo).toEqual([{ sentenceId: 2, memoKo: "뜻 메모" }]);
    expect(log.status).toEqual(["translation_check->completed"]);
  });

  it("메모 번역이 실패해도 완료로 넘긴다", async () => {
    const { repo, log } = fakeRepo([row(1)]);
    expect(await replyTranslationChecksCore(session("translation_check"), [{ sentenceId: 1, agrees: false, memo: "x" }], repo, none)).toEqual({ ok: true });
    expect(log.memoKo).toHaveLength(0);
    expect(log.status).toEqual(["translation_check->completed"]);
  });

  it("빠진 줄, 남의 줄, 겹친 줄, 긴 메모, 잘못된 모양은 받지 않는다", async () => {
    const bad: unknown[] = [
      [{ sentenceId: 1, agrees: true }],
      [{ sentenceId: 1, agrees: true }, { sentenceId: 3, agrees: true }],
      [{ sentenceId: 1, agrees: true }, { sentenceId: 1, agrees: true }, { sentenceId: 2, agrees: true }],
      [{ sentenceId: 1, agrees: true }, { sentenceId: 2, agrees: false, memo: "가".repeat(TRANSLATION_MEMO_MAX + 1) }],
      [{ sentenceId: 1, agrees: "yes" }, { sentenceId: 2, agrees: true }],
      { sentenceId: 1 },
    ];
    for (const input of bad) {
      const { repo, log } = fakeRepo([row(1), row(2)]);
      expect(await replyTranslationChecksCore(session("translation_check"), input, repo, none)).toEqual({ ok: false, reason: "invalid_input" });
      expect(log.replies).toHaveLength(0);
    }
  });

  it("메모는 글자 수로 센다 (100자 꼭 맞으면 받는다)", async () => {
    const { repo } = fakeRepo([row(1)]);
    expect(await replyTranslationChecksCore(session("translation_check"), [{ sentenceId: 1, agrees: false, memo: "中".repeat(TRANSLATION_MEMO_MAX) }], repo, none)).toEqual({ ok: true });
  });

  it("완료면 그대로, 다른 단계면 거절", async () => {
    const { repo } = fakeRepo([row(1)]);
    expect(await replyTranslationChecksCore(session("completed"), [], repo, none)).toEqual({ ok: true });
    expect(await replyTranslationChecksCore(session("followup"), [], repo, none)).toEqual({ ok: false, reason: "wrong_stage" });
  });
});
