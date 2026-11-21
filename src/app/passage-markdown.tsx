// 제시문 마크다운 표시 (FRD 4절). 학생 응시 화면·교수 답안지·교수 설정 미리보기가 같이 쓴다.
// 훅이 없어 서버·클라이언트 컴포넌트 어디서나 쓸 수 있다.
//
// 받는 것: 코드 블록(```), 표, 굵게·기울임, 목록, 인용. 문법 색칠은 하지 않는다.
// 받지 않는 것:
//   * 원시 HTML: rehype-raw를 쓰지 않는다. <script> 같은 글은 글자 그대로 보인다.
//   * 링크·그림: 시험 중 밖으로 나가거나 외부 파일을 불러오지 않게, 글자만 남긴다.
//   * 네 칸 들여쓰기 코드: 번역이 지키는 건 펜스 블록뿐이라(exam-ai/code-fence.ts) 화면도 펜스만 코드로 그린다.
// 한 줄 바꿈은 줄바꿈 그대로 보인다 (remark-breaks). 예전 평문 제시문이 지금처럼 보이게.
import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

const ALLOWED_ELEMENTS = [
  "p", "br", "strong", "em", "del", "code", "pre", "blockquote", "hr",
  "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tr", "th", "td", "input",
];

/** 네 칸 들여쓰기 코드 블록을 끈다 (micromark 확장). */
function remarkNoIndentedCode(this: { data(): unknown }) {
  const data = this.data() as { micromarkExtensions?: unknown[] };
  data.micromarkExtensions = [...(data.micromarkExtensions ?? []), { disable: { null: ["codeIndented"] } }];
}

const REMARK_PLUGINS = [remarkGfm, remarkBreaks, remarkNoIndentedCode];

const COMPONENTS: Components = {
  // 넓은 표는 표만 가로로 밀린다 (페이지 전체가 밀리지 않게).
  table: ({ children }) => (
    <div className="passage-md-table">
      <table>{children}</table>
    </div>
  ),
};

export function PassageMarkdown({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`passage-md ${className}`}>
      <Markdown remarkPlugins={REMARK_PLUGINS} allowedElements={ALLOWED_ELEMENTS} unwrapDisallowed components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  );
}
