import Link from "next/link";
import { Suspense } from "react";

import { getExamView } from "@/lib/student/exam";
import { StudentSessionError } from "@/lib/student/session";

import { entryText, t } from "./i18n";
import { AnswerSheet } from "./screens/answer-sheet";
import { StudentBar } from "./screens/common";
import { LanguageChooser, StartButton } from "./screens/entry";
import { FollowupPreparing, FollowupRound } from "./screens/followup";
import { TranslationCheck } from "./screens/translation-check";

/** 이 화면의 서버 액션 한도. Claude를 부르는 것은 번역 확인 답의 메모 번역(한 번, 최대 30초, 다시 부르지 않음)뿐이다. AI 질문·확인 질문·번역 확인 준비는 각자의 route가 한도를 정한다. */
export const maxDuration = 60;

// 응시 화면 (S3). 쿠키를 읽으므로 Suspense 안에서 그린다 (cacheComponents). 남은 시간은 서버 시각으로 센 값을 내려보낸다.
export default function ExamPage() {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense
        fallback={
          <>
            <StudentBar language={null} />
            <p className="page max-w-3xl text-zinc-500">…</p>
          </>
        }
      >
        <ExamScreen />
      </Suspense>
    </main>
  );
}

async function ExamScreen() {
  let view;
  try {
    view = await getExamView();
  } catch (e) {
    if (e instanceof StudentSessionError) {
      return (
        <>
          <StudentBar language={null} />
          <SessionProblem problem={e.problem} />
        </>
      );
    }
    throw e;
  }
  const text = t(view.language);
  // 응시·확인 질문 화면은 남은 시간이 붙은 바를 스스로 그린다.
  const bar = <StudentBar language={view.language} />;

  if (view.status === "entered" && view.language === null) {
    return (
      <>
        {bar}
        <LanguageChooser languages={view.languages} />
      </>
    );
  }

  if (view.status === "entered") {
    return (
      <>
        {bar}
        <div className="page max-w-3xl">
          <h1>{text.guideTitle}</h1>
          <p>{text.durationNote(view.durationMinutes)}</p>
          {/* 소문항 원문은 보여 주지 않는다: 시작 시각은 [시작]을 누를 때 적히므로, 여기서 문제를 읽으면 시간 밖에서 구상하게 된다. */}
          {view.questions.flatMap((q) =>
            q.subquestions.map((s) => (
              <section key={s.subquestionId} className="card">
                <h2>
                  {view.questions.length > 1 && `${text.question(q.position)} · `}
                  {text.subquestion(s.position)}
                </h2>
                <AiScope scope={s.aiScope} limit={s.aiQuestionLimit} text={text} />
              </section>
            )),
          )}
          <ul className="card flex list-disc flex-col gap-2 pl-9 text-sm text-zinc-700">
            {view.sequence && <li>{text.sequenceGuide}</li>}
            <li>{text.awayNotice}</li>
            <li>{text.followupNotice}</li>
            <li>{text.refusalNotice}</li>
            <li>{text.translationCheckNotice}</li>
          </ul>
          <StartButton language={view.language!} />
        </div>
      </>
    );
  }

  if (view.status === "in_progress") return <AnswerSheet view={view} />;

  // 확인 질문 (시험 전체 3회): 열린 회차가 없으면 준비 화면이 다음 질문 만들기를 부르고, 다 되면 그 회차(5분)를 다시 그린다.
  // 회차가 바뀌면 화면을 새로 만든다 (key): 답 칸·타이머·준비 요청이 앞 회차의 것을 이어 쓰지 않게.
  if (view.status === "followup") {
    const f = view.followup;
    if (f?.stage === "round") return <FollowupRound key={`round-${f.round}`} view={view} round={f} />;
    return (
      <>
        {bar}
        <FollowupPreparing key={`prep-${f?.nextRound ?? 1}`} language={view.language} nextRound={f?.nextRound ?? 1} total={f?.total ?? 3} />
      </>
    );
  }

  // 번역 확인: 화면이 번역·뜻 비교를 부르고, 확인할 문장이 없으면 서버가 완료로 넘긴다.
  if (view.status === "translation_check") {
    return (
      <>
        {bar}
        <TranslationCheck language={view.language} />
      </>
    );
  }
  return (
    <>
      {bar}
      <div className="page max-w-3xl">
        <p className="card">{text.finished}</p>
      </div>
    </>
  );
}

function AiScope(props: {
  scope: { enabled: boolean; allowed: string[]; forbidden: string[]; translatedGuide: string | null };
  limit: number;
  text: ReturnType<typeof t>;
}) {
  const { scope, limit, text } = props;
  if (!scope.enabled) return <p className="mt-3 text-sm font-medium text-zinc-600">{text.aiOff}</p>;
  return (
    <div className="mt-3 flex flex-col gap-2 text-sm">
      {scope.translatedGuide ? (
        <p className="whitespace-pre-line">{scope.translatedGuide}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="font-medium text-emerald-800">{text.aiAllowed}</p>
            <ul className="list-disc pl-5">
              {scope.allowed.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-medium text-red-800">{text.aiForbidden}</p>
            <ul className="list-disc pl-5">
              {scope.forbidden.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <p className="text-zinc-600">{text.aiLimit(limit)}</p>
    </div>
  );
}

function SessionProblem({ problem }: { problem: keyof typeof entryText.session }) {
  return (
    <div className="page max-w-md py-16">
      <p role="alert" className="notice notice-error">
        {entryText.session[problem]}
      </p>
      <Link href="/" className="link">
        {entryText.backToEntry}
      </Link>
    </div>
  );
}
