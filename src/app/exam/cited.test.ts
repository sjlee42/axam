import { describe, expect, it } from "vitest";

import { type CitedMaterial, citedLabel } from "./cited";
import { t } from "./i18n";

const materials: CitedMaterial[] = [
  { materialId: 7, title: "03-동기부여", unit: "page" },
  { materialId: 8, title: "보충 자료", unit: "page" },
  { materialId: 9, title: "용어 정리", unit: "section" },
];

describe("인용 위치 표시 (FRD: 파일 이름 · 쪽 번호)", () => {
  it("자료가 하나여도 파일 이름을 붙인다", () => {
    expect(citedLabel([{ material_id: 7, page: 21 }, { material_id: 7, page: 29 }], materials, t("ko"))).toBe("강의자료 03-동기부여 · 21쪽, 29쪽");
  });

  it("자료가 여럿이면 자료마다 이름을 붙이고, 응답이 달라도 같은 자료는 같은 이름이다 (번호를 응답마다 다시 매기지 않는다)", () => {
    const ko = t("ko");
    expect(citedLabel([{ material_id: 8, page: 2 }], materials, ko)).toBe("강의자료 보충 자료 · 2쪽");
    expect(citedLabel([{ material_id: 8, page: 2 }, { material_id: 7, page: 21 }, { material_id: 8, page: 3 }], materials, ko)).toBe(
      "강의자료 03-동기부여 · 21쪽 / 보충 자료 · 2쪽, 3쪽",
    );
  });

  it("응시 언어의 쪽 표기를 쓴다", () => {
    expect(citedLabel([{ material_id: 7, page: 21 }], materials, t("en"))).toBe("Course materials: 03-동기부여 · p. 21");
    expect(citedLabel([{ material_id: 7, page: 21 }], materials, t("zh"))).toBe("课程资料 03-동기부여 · 第21页");
  });

  it("md·html 자료는 절로 적는다 (세 언어)", () => {
    const cite = [{ material_id: 9, page: 3 }];
    expect(citedLabel(cite, materials, t("ko"))).toBe("강의자료 용어 정리 · 3절");
    expect(citedLabel(cite, materials, t("en"))).toBe("Course materials: 용어 정리 · §3");
    expect(citedLabel(cite, materials, t("zh"))).toBe("课程资料 용어 정리 · 第3节");
  });

  it("쪽 자료와 절 자료를 한 답에서 같이 인용하면 자료마다 제 단위를 쓴다", () => {
    expect(citedLabel([{ material_id: 9, page: 1 }, { material_id: 7, page: 21 }], materials, t("ko"))).toBe("강의자료 03-동기부여 · 21쪽 / 용어 정리 · 1절");
  });

  it("목록에 없는 자료 번호는 이름 없이 쪽만 (자료 번호는 학생에게 뜻이 없다)", () => {
    expect(citedLabel([{ material_id: 99, page: 4 }], materials, t("ko"))).toBe("강의자료 4쪽");
  });
});
