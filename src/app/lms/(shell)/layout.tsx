import { LmsRail } from "../frame/rail";
import { LmsTopBar } from "../frame/top-bar";

// 시연용 LMS의 바깥 틀: 위쪽 띠(이름·로그아웃) + 왼쪽 아이콘 줄. 조각은 lms/frame에 있고, LMS에서 들어온 교수 시험 화면도 같이 쓴다.
export default function LmsShellLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="lms flex flex-1 flex-col bg-white text-(--lms-ink)">
      <LmsTopBar />
      <div className="flex flex-1">
        <LmsRail />
        {children}
      </div>
    </div>
  );
}
