// 시간 규칙 (DB 마이그레이션 20261119064046과 같은 값). 남은 시간은 서버 시각으로 계산한다.
import { describe, expect, it } from "vitest";

import {
  attemptDeadline,
  DEADLINE_GRACE_SECONDS,
  followupDeadline,
  isPastDeadline,
  remainingSeconds,
} from "./rules";

const t = (iso: string) => new Date(iso);

describe("마감 계산", () => {
  it("응시 마감 = 시작 + 시험 시간 + 연장 합", () => {
    expect(attemptDeadline(t("2026-11-19T10:00:00Z"), 60, [])).toEqual(t("2026-11-19T11:00:00Z"));
    expect(attemptDeadline(t("2026-11-19T10:00:00Z"), 60, [600, -120])).toEqual(t("2026-11-19T11:08:00Z"));
  });

  it("확인 질문 마감 = 시작 + 10분, 시작 전이면 없음", () => {
    expect(followupDeadline(t("2026-11-19T11:00:00Z"))).toEqual(t("2026-11-19T11:10:00Z"));
    expect(followupDeadline(null)).toBeNull();
  });

  it("마감 지남: 여유 안은 받고, 여유를 넘으면 막는다. 마감이 없으면 막는다", () => {
    const deadline = t("2026-11-19T11:00:00Z");
    expect(isPastDeadline(t("2026-11-19T11:00:15Z"), deadline, DEADLINE_GRACE_SECONDS)).toBe(false);
    expect(isPastDeadline(t("2026-11-19T11:00:16Z"), deadline, DEADLINE_GRACE_SECONDS)).toBe(true);
    expect(isPastDeadline(t("2026-11-19T11:00:01Z"), deadline, 0)).toBe(true);
    expect(isPastDeadline(t("2026-11-19T10:00:00Z"), null, DEADLINE_GRACE_SECONDS)).toBe(true);
  });
});

describe("남은 시간 (화면에 보여 주는 초)", () => {
  const deadline = t("2026-11-19T11:00:00Z");

  it("남은 초를 올림으로 센다 (0.2초 남았으면 1초)", () => {
    expect(remainingSeconds(t("2026-11-19T10:59:00Z"), deadline)).toBe(60);
    expect(remainingSeconds(t("2026-11-19T10:59:59.800Z"), deadline)).toBe(1);
  });

  it("마감이 지나면 0 (음수로 내려가지 않는다). 여유 15초는 화면에 보이지 않는다", () => {
    expect(remainingSeconds(deadline, deadline)).toBe(0);
    expect(remainingSeconds(t("2026-11-19T11:00:10Z"), deadline)).toBe(0);
  });

  it("마감이 없으면 null", () => {
    expect(remainingSeconds(t("2026-11-19T10:00:00Z"), null)).toBeNull();
  });
});
