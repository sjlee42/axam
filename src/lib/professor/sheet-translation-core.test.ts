import { describe, expect, it } from "vitest";

import type { AttemptTranslationResult } from "../attempt-translation-core";
import { translateSheetCore, type SheetTranslationRepo } from "./sheet-translation-core";

function setup(status: Awaited<ReturnType<SheetTranslationRepo["findAttemptStatus"]>>, result: AttemptTranslationResult) {
  const asked: string[] = [];
  const translated: number[] = [];
  const repo: SheetTranslationRepo = {
    findAttemptStatus: async (examId, attemptId) => {
      asked.push(`${examId}:${attemptId}`);
      return status;
    },
  };
  const translate = async (attemptId: number) => {
    translated.push(attemptId);
    return result;
  };
  return { repo, translate, asked, translated };
}

const done: AttemptTranslationResult = { ok: true, skipped: false, translated: 4, failed: 1, changed: null };

describe("translateSheetCore", () => {
  it("보이는 완료 응시만 옮기고, 넣은 수와 실패한 칸 수를 돌려준다", async () => {
    const t = setup("completed", done);
    expect(await translateSheetCore({ examId: 3, attemptId: 7 }, t.repo, t.translate)).toEqual({ ok: true, translated: 4, failed: 1 });
    expect(t.asked).toEqual(["3:7"]);
    expect(t.translated).toEqual([7]);
  });

  it("번호가 틀리거나 보이지 않으면 not_found, 끝나지 않은 응시는 not_completed (둘 다 옮기지 않는다)", async () => {
    for (const input of [{ examId: "3", attemptId: 7 }, { examId: 3, attemptId: 1.5 }, { examId: 3, attemptId: 0 }]) {
      const t = setup("completed", done);
      expect(await translateSheetCore(input, t.repo, t.translate)).toEqual({ ok: false, reason: "not_found" });
      expect(t.asked).toEqual([]);
    }
    const hidden = setup(null, done);
    expect(await translateSheetCore({ examId: 3, attemptId: 7 }, hidden.repo, hidden.translate)).toEqual({ ok: false, reason: "not_found" });
    const writing = setup("followup", done);
    expect(await translateSheetCore({ examId: 3, attemptId: 7 }, writing.repo, writing.translate)).toEqual({ ok: false, reason: "not_completed" });
    expect([...hidden.translated, ...writing.translated]).toEqual([]);
  });

  it("한국어 응시는 0건", async () => {
    const t = setup("completed", { ok: true, skipped: true });
    expect(await translateSheetCore({ examId: 3, attemptId: 7 }, t.repo, t.translate)).toEqual({ ok: true, translated: 0, failed: 0 });
  });
});
