import { ProfBar } from "../parts";
import { profText } from "../text";
import { LoginForm } from "./login-form";

// 교수 로그인 (S5의 입구). 이미 로그인했어도 이 화면은 그대로 보인다 (다른 계정으로 바꿔 들어올 수 있게).
export default function LoginPage() {
  return (
    <>
      <ProfBar />
      <main className="flex flex-1 flex-col items-center px-4 py-12 sm:py-20">
        <div className="card flex w-full max-w-sm flex-col gap-6 p-8">
          <h1>{profText.loginTitle}</h1>
          <LoginForm />
        </div>
      </main>
    </>
  );
}
