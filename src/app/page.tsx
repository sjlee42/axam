import { redirect } from "next/navigation";

// 첫 화면은 LMS(/lms). 교수·학생 모두 LMS로 로그인해서 들어온다 (로그인 전이면 /lms가 /lms/login으로 보낸다).
export default function Home(): never {
  redirect("/lms");
}
