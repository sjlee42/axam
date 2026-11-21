import { deleteExamText } from "./delete-exam";
import { extensionText } from "./extension";
import { generalText } from "./general";
import { gradingText } from "./grading";
import { leakCheckText, sampleText } from "./leak-check";
import { loginText } from "./login";
import { materialsText } from "./materials";
import { setupText } from "./setup";
import { statusText } from "./status";
import { translationText } from "./translation";

// 교수 화면 글 (교수 화면은 한국어만). 기능마다 파일을 나누고 여기서 하나로 모은다 (로그인 화면은 login.ts).
export const profText = {
  ...generalText,
  ...loginText,
  ...gradingText,
  ...extensionText,
  ...setupText,
  ...statusText,
  ...translationText,
  ...materialsText,
  ...leakCheckText,
  ...deleteExamText,
};

export { sampleText };
