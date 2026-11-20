import Link from "next/link";
import { Suspense } from "react";

import { getExamView } from "@/lib/student/exam";
import { StudentSessionError } from "@/lib/student/session";

import { entryText, t } from "./i18n";
import { AnswerSheet, FollowupPreparing, FollowupSheet, LanguageChooser, StartButton, TranslationCheck } from "./screens";

/** 이 화면의 서버 액션 한도. Claude를 부르는 것은 번역 확인 답의 메모 번역(한 번, 최대 30초, 다시 부르지 않음)뿐이다. AI 질문·확인 질문·번역 확인 준비는 각자의 route가 한도를 정한다. */
export const maxDuration = 60;

// 응시 화면 (S3). 쿠키를 읽으므로 Suspense 안에서 그린다 (cacheComponents). 남은 시간은 서버 시각으로 센 값을 내려보낸다.
export default function ExamPage() {
  return (
    <main className="flex flex-1 flex-col bg-zinc-50">
      <Suspense fallback={<p className="p-8 text-zinc-500">…</p>}>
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
    if (e instanceof StudentSessionError) return <SessionProblem problem={e.problem} />;
    throw e;
  }
  const text = t(view.language);

  if (view.status === "entered" && view.language === null) return <LanguageChooser />;

  if (view.status === "entered") {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10">
        <h1 className="text-2xl font-semibold">{text.guideTitle}</h1>
        <p>{text.durationNote(view.durationMinutes)}</p>
        {/* 소문항 원문은 보여 주지 않는다: 시작 시각은 [시작]을 누를 때 적히므로, 여기서 문제를 읽으면 시간 밖에서 구상하게 된다. */}
        {view.questions.flatMap((q) =>
          q.subquestions.map((s) => (
            <section key={s.subquestionId} className="rounded-lg border border-zinc-200 bg-white p-5">
              <h2 className="font-semibold">
                {view.questions.length > 1 && `${text.question(q.position)} · `}
                {text.subquestion(s.position)}
              </h2>
              <AiScope scope={s.aiScope} limit={s.aiQuestionsLeft} text={text} />
            </section>
          )),
        )}
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-zinc-700">
          <li>{text.followupNotice}</li>
          <li>{text.refusalNotice}</li>
          <li>{text.translationCheckNotice}</li>
        </ul>
        <StartButton language={view.language!} />
      </div>
    );
  }

  if (view.status === "in_progress") return <AnswerSheet view={view} />;

  // 확인 질문 (S4): 준비 중이면 화면이 준비를 부르고, 다 되면 10분이 시작된 화면을 다시 그린다.
  if (view.status === "followup") {
    return view.followup?.ready ? <FollowupSheet view={view} /> : <FollowupPreparing language={view.language} />;
  }

  // 번역 확인 (B-7 기본): 화면이 번역·뜻 비교를 부르고, 확인할 문장이 없으면 서버가 완료로 넘긴다.
  if (view.status === "translation_check") return <TranslationCheck language={view.language} />;
  return <p className="mx-auto max-w-3xl px-4 py-10">{text.finished}</p>;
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
    <div className="mx-auto flex max-w-md flex-col gap-4 px-4 py-16">
      <p role="alert">{entryText.session[problem]}</p>
      <Link href="/" className="underline">
        {entryText.backToEntry}
      </Link>
    </div>
  );
}
