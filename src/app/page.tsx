import { EnterForm } from "./enter-form";
import { entryText } from "./exam/i18n";

// 학생 입장 화면: 학번·이름·시험ID를 받는다 (학생에게는 계정이 없다. 언어를 고르기 전이라 세 언어를 함께 쓴다).
export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center bg-zinc-50 px-4">
      <div className="flex w-full max-w-sm flex-col gap-6 rounded-xl border border-zinc-200 bg-white p-8">
        <h1 className="text-2xl font-semibold tracking-tight">{entryText.title}</h1>
        <EnterForm />
      </div>
    </main>
  );
}
