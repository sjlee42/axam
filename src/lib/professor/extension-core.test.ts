import { describe, expect, it } from "vitest";

import { addTimeExtensionsCore, formatExtension, parseExtensionInput, type ExtensionAttempt, type ExtensionRepo } from "./extension-core";

function repo(examStatus: Awaited<ReturnType<ExtensionRepo["findExamStatus"]>>, attempts: ExtensionAttempt[]) {
  const inserted: { attemptId: number; seconds: number; reason: string }[] = [];
  const r: ExtensionRepo = {
    findExamStatus: async () => examStatus,
    findAttempts: async (_examId, ids) => attempts.filter((a) => ids.includes(a.id)),
    insert: async (rows) => {
      inserted.push(...rows);
      return true;
    },
  };
  return { r, inserted };
}

const attempt = (id: number, status: ExtensionAttempt["status"], extensionSeconds: number[] = []): ExtensionAttempt => ({
  id,
  pseudonym: `P-${id}`,
  status,
  extensionSeconds,
});

const base = { examId: 7, attemptIds: [1, 2], minutes: 5, reason: "  AI 장애 10:12~10:17  " };

describe("time extensions", () => {
  it("고른 응시마다 같은 분·사유로 한 줄씩 넣는다 (겹친 번호는 하나로)", async () => {
    const { r, inserted } = repo("open", [attempt(1, "in_progress"), attempt(2, "issued"), attempt(3, "in_progress")]);
    expect(await addTimeExtensionsCore({ ...base, attemptIds: [1, 2, 1] }, r)).toEqual({ ok: true, count: 2 });
    expect(inserted).toEqual([
      { attemptId: 1, seconds: 300, reason: "AI 장애 10:12~10:17" },
      { attemptId: 2, seconds: 300, reason: "AI 장애 10:12~10:17" },
    ]);
  });

  it("0분, 범위 밖, 소수, 빈 사유, 긴 사유, 여러 줄 사유, 빈 목록은 받지 않는다", () => {
    for (const bad of [
      { minutes: 0 },
      { minutes: 121 },
      { minutes: -121 },
      { minutes: 1.5 },
      { reason: "   " },
      { reason: "가".repeat(201) },
      { reason: "한 줄\n두 줄" },
      { attemptIds: [] },
      { attemptIds: [0] },
      { examId: "7" },
    ]) {
      expect(parseExtensionInput({ ...base, ...bad })).toBeNull();
    }
    expect(parseExtensionInput({ ...base, minutes: -120, reason: "가".repeat(200) })).not.toBeNull();
  });

  it("시험이 준비 완료·응시 중일 때만, 안 보이는 시험·다른 시험의 응시는 not_found", async () => {
    expect(await addTimeExtensionsCore(base, repo("grading", [attempt(1, "in_progress"), attempt(2, "in_progress")]).r)).toEqual({ ok: false, reason: "exam_closed" });
    expect(await addTimeExtensionsCore(base, repo("checking", []).r)).toEqual({ ok: false, reason: "exam_closed" });
    expect(await addTimeExtensionsCore(base, repo(null, []).r)).toEqual({ ok: false, reason: "not_found" });
    // 2번이 이 시험(교수)에서 보이지 않는다
    const { r, inserted } = repo("open", [attempt(1, "in_progress")]);
    expect(await addTimeExtensionsCore(base, r)).toEqual({ ok: false, reason: "not_found" });
    expect(inserted).toEqual([]);
  });

  it("제출한 응시가 섞이면 아무것도 넣지 않고 그 가명을 알려 준다", async () => {
    const { r, inserted } = repo("open", [attempt(1, "in_progress"), attempt(2, "followup")]);
    expect(await addTimeExtensionsCore(base, r)).toEqual({ ok: false, reason: "submitted", pseudonyms: ["P-2"] });
    expect(inserted).toEqual([]);
  });

  it("음수는 바로잡기용: 연장 합이 음수가 되면 받지 않는다", async () => {
    const { r, inserted } = repo("open", [attempt(1, "in_progress", [600]), attempt(2, "in_progress", [300])]);
    expect(await addTimeExtensionsCore({ ...base, minutes: -10 }, r)).toEqual({ ok: false, reason: "negative_total", pseudonyms: ["P-2"] });
    expect(await addTimeExtensionsCore({ ...base, attemptIds: [1], minutes: -10 }, r)).toEqual({ ok: true, count: 1 });
    expect(inserted).toEqual([{ attemptId: 1, seconds: -600, reason: "AI 장애 10:12~10:17" }]);
  });

  it("확인 뒤 DB가 거절하면(그 사이 제출) 다시 읽어 같은 실패 이유로 알린다", async () => {
    let reads = 0;
    const r: ExtensionRepo = {
      findExamStatus: async () => "open",
      findAttempts: async () => (reads++ === 0 ? [attempt(1, "in_progress"), attempt(2, "in_progress")] : [attempt(1, "in_progress"), attempt(2, "followup")]),
      insert: async () => false,
    };
    expect(await addTimeExtensionsCore(base, r)).toEqual({ ok: false, reason: "submitted", pseudonyms: ["P-2"] });
  });

  it("연장 합 글", () => {
    expect(formatExtension(0)).toBeNull();
    expect(formatExtension(600)).toBe("+10분");
    expect(formatExtension(-300)).toBe("-5분");
    expect(formatExtension(90)).toBe("+1분 30초");
    expect(formatExtension(-30)).toBe("-30초");
  });
});
