// 교수 로그인 판단 (구현순서 C-1). next/*·server-only에 기대지 않는다. 쿠키와 Supabase는 read/auth.ts·화면이 넘긴다.

export type ProfessorAuthProblem = "not_logged_in" | "not_professor";

export type ProfessorAuthDeps = {
  /** 로그인한 사용자 id (auth.getClaims()의 sub). 로그인 안 됐으면 null. */
  getUserId(): Promise<string | null>;
  /** professors에서 그 사용자. 교수의 로그인 정보로 읽으므로 자기 줄만 보인다. */
  findProfessor(userId: string): Promise<{ name: string } | null>;
};

export type ProfessorAuthResult = { ok: true; professorId: string; name: string } | { ok: false; problem: ProfessorAuthProblem };

/** 로그인만으로는 교수가 아니다: professors에 줄이 있어야 한다 (공개 가입이 열려 있어도 교수 화면에 못 들어온다). */
export async function resolveProfessor(deps: ProfessorAuthDeps): Promise<ProfessorAuthResult> {
  const userId = await deps.getUserId();
  if (!userId) return { ok: false, problem: "not_logged_in" };
  const professor = await deps.findProfessor(userId);
  if (!professor) return { ok: false, problem: "not_professor" };
  return { ok: true, professorId: userId, name: professor.name };
}

const MAX_EMAIL = 254;
const MAX_PASSWORD = 200;

/** 로그인 칸 읽기. 이메일은 공백을 지우고 소문자로, 비밀번호는 그대로. 맞지 않으면 null. */
export function parseLoginForm(form: FormData): { email: string; password: string } | null {
  const email = form.get("email");
  const password = form.get("password");
  if (typeof email !== "string" || typeof password !== "string") return null;
  const e = email.trim().toLowerCase();
  if (e.length === 0 || e.length > MAX_EMAIL || !e.includes("@")) return null;
  if (password.length === 0 || password.length > MAX_PASSWORD) return null;
  return { email: e, password };
}
