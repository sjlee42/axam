import { profText } from "../text";
import { LoginForm } from "./login-form";

// 교수 로그인 (S5의 입구). 이미 로그인했어도 이 화면은 그대로 보인다 (다른 계정으로 바꿔 들어올 수 있게).
export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center bg-zinc-50 px-4">
      <div className="flex w-full max-w-sm flex-col gap-6 rounded-xl border border-zinc-200 bg-white p-8">
        <h1 className="text-2xl font-semibold tracking-tight">{profText.loginTitle}</h1>
        <LoginForm />
      </div>
    </main>
  );
}
