// 시연용 LMS 로그인 칸 읽기와 로그인한 사람 가리기. next/*·server-only에 기대지 않는다.
// 교수·학생 모두 이메일과 비밀번호로 들어온다. 학생 계정은 scripts/create_student.ts로 만든다.

const MAX_EMAIL = 254;
const MAX_PASSWORD = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 이메일 칸 + 비밀번호 칸 → 로그인에 쓸 이메일·비밀번호. 이메일 꼴이 아니거나 비어 있으면 null. */
export function parseLmsLogin(form: FormData): { email: string; password: string } | null {
  const typed = form.get("email");
  const password = form.get("password");
  if (typeof typed !== "string" || typeof password !== "string") return null;
  const email = typed.trim().toLowerCase();
  if (email.length > MAX_EMAIL || !EMAIL.test(email)) return null;
  if (password.length === 0 || password.length > MAX_PASSWORD) return null;
  return { email, password };
}

export type LmsViewer = { role: "professor"; name: string } | { role: "student"; name: string; studentNo: string };

/** 로그인 정보의 app_metadata (학생 계정에만 role·student_no·name이 있다. 서버 열쇠로만 쓸 수 있는 칸이라 학생이 못 고친다). */
type AppMetadata = Record<string, unknown> | undefined;

/** 교수 줄이 있으면 교수, app_metadata가 학생이면 학생, 둘 다 아니면 null (화면에 들어올 수 없음). */
export function resolveLmsViewer(professor: { name: string } | null, appMetadata: AppMetadata): LmsViewer | null {
  if (professor) return { role: "professor", name: professor.name };
  if (appMetadata?.role !== "student") return null;
  const { student_no: studentNo, name } = appMetadata;
  if (typeof studentNo !== "string" || typeof name !== "string" || !studentNo || !name) return null;
  return { role: "student", name, studentNo };
}
