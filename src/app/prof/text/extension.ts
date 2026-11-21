import { EXTENSION_MAX_MINUTES, EXTENSION_REASON_MAX } from "@/lib/professor/extension-core";
import { failTexts } from "./common";

export const extensionText = {
  // 시간 연장 (FRD 2·3·8절, 구현순서 B-8). 학생 목록에서 응시를 골라 넣는다.
  extensionTitle: "시간 연장",
  extensionNote:
    "학생 목록에서 연장할 응시를 고르고 분과 사유를 넣습니다. 고른 응시마다 같은 시간이 더해집니다. 잘못 넣었으면 지우지 않고 음수(예: -5)로 바로잡습니다. 제출한 응시는 연장할 수 없습니다.",
  extensionScreenNote: "학생 화면의 타이머는 바로 바뀌지 않습니다. 늘린 경우 타이머가 0이 되면 남은 시간을 다시 받아 이어 씁니다.",
  extensionColumn: "연장",
  extensionSelectAll: "연장할 수 있는 응시 모두 고르기",
  extensionSelectLabel: (pseudonym: string) => `${pseudonym} 연장에 고르기`,
  extensionMinutesLabel: `분 (-${EXTENSION_MAX_MINUTES} ~ ${EXTENSION_MAX_MINUTES}, 0 제외)`,
  extensionReasonLabel: `사유 (${EXTENSION_REASON_MAX}자까지)`,
  extensionReasonPlaceholder: "예: AI 장애 10:12~10:17",
  extensionSelected: (n: number) => `고른 응시 ${n}명`,
  extensionButton: "연장 넣기",
  extensionConfirm: (n: number, minutes: number, reason: string) =>
    `${n}명에게 ${minutes > 0 ? `${minutes}분 늘립니다` : `${-minutes}분 줄입니다`}.\n사유: ${reason}\n넣은 줄은 지울 수 없습니다 (바로잡으려면 반대 부호로 한 번 더 넣습니다). 넣을까요?`,
  extensionDone: (n: number, minutes: number) => `${n}명에게 ${minutes > 0 ? "+" : ""}${minutes}분을 넣었습니다.`,
  extensionHistory: (rows: { text: string; reason: string }[]) => rows.map((r) => `${r.text} ${r.reason}`).join("\n"),
  extensionErrors: {
    invalid: `고른 응시가 있는지, 분이 -${EXTENSION_MAX_MINUTES}~${EXTENSION_MAX_MINUTES} 사이의 0 아닌 정수인지, 사유를 한 줄(${EXTENSION_REASON_MAX}자까지)로 적었는지 확인해 주세요.`,
    not_found: "고른 응시를 찾을 수 없습니다. 화면을 새로 고쳐 주세요.",
    exam_closed: "시험이 준비 완료나 응시 중일 때만 연장할 수 있습니다.",
    ...failTexts("넣지"),
  } as Record<string, string>,
  extensionSubmitted: (pseudonyms: string[]) => `이미 제출한 응시가 있어 아무것도 넣지 않았습니다: ${pseudonyms.join(", ")}`,
  extensionNegative: (pseudonyms: string[]) => `연장 합이 0보다 작아지는 응시가 있어 아무것도 넣지 않았습니다: ${pseudonyms.join(", ")}`,
};
