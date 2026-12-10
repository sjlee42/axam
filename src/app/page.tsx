import { redirect } from "next/navigation";

import { demoActive } from "@/lib/demo/config";

import { enterDemoAction } from "./demo-actions";

// 첫 화면. 공개 데모(열쇠 없음)에서는 로그인 대신 교수·학생 중 하나를 골라 들어간다 (lib/demo/config.ts).
// 실제 DB에 붙어 있으면 예전처럼 LMS(/lms)로 보낸다 (로그인 전이면 /lms가 /lms/login으로 보낸다).
export default function Home() {
  if (!demoActive()) redirect("/lms");
  return (
    <main className="flex flex-1 flex-col items-center justify-center bg-zinc-50 px-4 py-16">
      <div className="flex w-full max-w-2xl flex-col gap-10">
        <header className="flex flex-col gap-3">
          <p className="text-sm font-medium text-zinc-600">2026 가천 AX 챌린지 본선 · 팀 룩백</p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">가천-AXAM</h1>
          <p className="text-lg leading-relaxed text-zinc-700">
            AI 사용을 허용한 서술형 시험에서, 교수가 학생의 이해 여부를 빠르게 확인하고 직접 채점하도록 돕는 웹 앱입니다.
          </p>
          <p className="font-semibold">AI는 정한 범위 안에서, 설명은 AI 없이, 점수는 끝까지 교수가.</p>
        </header>

        <form action={enterDemoAction} className="grid gap-4 sm:grid-cols-2">
          <RoleButton role="professor" title="교수로 둘러보기" lines={["시험 설정과 AI 허용 묶음", "학생 목록과 확인 문답 판정", "하이라이트가 붙은 답안지"]} />
          <RoleButton role="student" title="학생으로 둘러보기" lines={["응시 화면과 AI 허용 범위 안내", "소문항 옆 시험 AI 대화", "작성 중인 답안"]} />
        </form>

        <p className="text-[0.9375rem] leading-relaxed text-zinc-600">
          읽기 전용 데모입니다. 가상 학생들이 응시한 시험 하나를 녹화해 보여 주며, 저장과 AI 기능은 동작하지 않습니다. 로그인은 필요 없습니다.{" "}
          <a href="https://github.com/sjlee42/axam" className="underline underline-offset-2 hover:text-zinc-900">
            코드 보기 (GitHub)
          </a>
        </p>
      </div>
    </main>
  );
}

function RoleButton({ role, title, lines }: { role: "professor" | "student"; title: string; lines: string[] }) {
  return (
    <button
      type="submit"
      name="role"
      value={role}
      className="flex cursor-pointer flex-col gap-3 rounded-xl border border-zinc-300 bg-white p-6 text-left transition hover:border-zinc-900 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-zinc-900"
    >
      <span className="text-xl font-semibold">{title} →</span>
      <ul className="flex flex-col gap-1 text-[0.9375rem] text-zinc-600">
        {lines.map((l) => (
          <li key={l}>· {l}</li>
        ))}
      </ul>
    </button>
  );
}
