"use client";

import { createClient } from "@supabase/supabase-js";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type DragEvent, useCallback, useEffect, useRef, useState, useTransition } from "react";

import { MATERIALS_BUCKET } from "@/lib/professor/materials-core";

import { deleteMaterialAction, prepareMaterialUploadAction, registerMaterialAction } from "../../../actions";
import { profText } from "../../../text";

type SourceType = "pdf" | "md" | "html";
/** getExamSetup의 자료 한 줄 (약속_강의자료글자 4절). pages = 쪽(PDF) 또는 절(md·html) 수, converted = 글자가 들어간 쪽 수. */
type Material = { id: number; fileName: string; sourceType: SourceType; pages: number; converted: number; error: string | null };
type Message = { ok: boolean; text: string } | null;

/** convert 경로의 응답 (약속 3절). */
type ConvertResponse =
  | { ok: true; total: number; done: number; failedPages: number[]; finished: boolean }
  | { ok: false; reason: "unauthorized" | "not_found" | "locked" | "busy" | "error" };
/** 이 화면에서 지금 옮기는 중이거나 방금 멈춘 자료의 상태. 화면을 새로 그리면 서버 값(converted·error)이 기준이 된다. */
type Progress = { running: boolean; done: number; total: number; failedPages: number[]; error: string | null };

// 확장자 → 형식과 Storage에 붙일 형식 이름. 진짜 형식 검사는 서버가 내용으로 한다(bad_format·not_utf8).
// md·html은 text/plain으로 올린다: 서명 URL이 새어 나가도 브라우저가 html로 열지 않게.
const FORMATS: Record<SourceType, { ext: RegExp; contentType: string }> = {
  pdf: { ext: /\.pdf$/i, contentType: "application/pdf" },
  md: { ext: /\.md$/i, contentType: "text/plain; charset=utf-8" },
  html: { ext: /\.html$/i, contentType: "text/plain; charset=utf-8" },
};
const sourceTypeOf = (name: string): SourceType | null =>
  (Object.keys(FORMATS) as SourceType[]).find((t) => FORMATS[t].ext.test(name)) ?? null;
const unitOf = (t: SourceType) => (t === "pdf" ? "page" : "section");
const BUSY_RETRY_MS = 3000;
/** 옮기는 중에 설정 데이터를 다시 읽는 간격. convert 요청 한 번은 240초까지 돌아서, 그 사이 converted를 읽어 진행 표시를 올린다. */
const PROGRESS_REFRESH_MS = 10_000;
/** 끝나지 않았는데 진행도 없는 응답이 이만큼 연달아 오면 이어 부르기를 멈춘다 (서버가 같은 묶음을 끝없이 다시 부르는 경우를 화면에서 한 겹 더 막는다). */
const STALL_LIMIT = 2;

/** convert 경로를 한 번 부른다. 로그인이 끊기면 proxy가 로그인 화면으로 보내므로 redirect는 로그인 끊김으로 읽는다. */
async function callConvert(examId: number, materialId: number): Promise<ConvertResponse> {
  try {
    const res = await fetch(`/prof/exams/${examId}/materials/${materialId}/convert`, { method: "POST", redirect: "manual" });
    if (res.type === "opaqueredirect" || res.redirected || res.status === 401) return { ok: false, reason: "unauthorized" };
    if (!res.headers.get("content-type")?.includes("application/json")) return { ok: false, reason: "error" };
    return (await res.json()) as ConvertResponse;
  } catch {
    return { ok: false, reason: "error" };
  }
}

/**
 * 강의자료 (materials-core). ① 서버가 올릴 자리와 서명을 주면 ② 브라우저가 Storage로 바로 올리고 ③ 서버가 확인해 등록한다.
 * PDF는 등록한 뒤 ④ convert 경로를 끝날 때까지 이어 불러 쪽마다 글자로 옮긴다. md·html은 ③에서 절로 나뉘어 끝난다.
 * 브라우저의 공개 열쇠는 서명된 자리에 올리는 데만 쓰인다 (버킷은 비공개, 정책 없음).
 */
export function MaterialsSection({ examId, materials, editable }: { examId: number; materials: Material[]; editable: boolean }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<Message>(null);
  const [pending, startTransition] = useTransition();
  const [dragging, setDragging] = useState(false);
  const [stage, setStage] = useState<keyof typeof profText.uploadStages | null>(null);
  const [progress, setProgress] = useState<Record<number, Progress>>({});
  const running = useRef(new Set<number>());
  // 이 화면에서 멈춘 자료(오류·진행 없음). 다시 그려도 자동으로 이어 부르지 않고 [이어서 변환]을 기다린다.
  const stopped = useRef(new Set<number>());
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const fail = (reason: string) => setMessage({ ok: false, text: profText.materialErrors[reason] ?? profText.materialErrors.error });

  /**
   * ④ 다 옮기거나, 옮기지 못한 쪽이 나오거나, 오류가 날 때까지 convert를 이어 부른다. 다른 탭이 옮기는 중(busy)이면 기다렸다 다시.
   * 안전장치: 끝나지 않았다는 응답이 연달아 STALL_LIMIT번 왔는데 done이 늘지 않으면 멈춘다 (busy는 세지 않는다). startDone = 부르기 전 옮긴 쪽 수.
   */
  const convert = useCallback(
    async (materialId: number, startDone: number) => {
      if (running.current.has(materialId)) return;
      running.current.add(materialId);
      stopped.current.delete(materialId);
      const fresh: Progress = { running: true, done: 0, total: 0, failedPages: [], error: null };
      const set = (p: Partial<Progress>) => setProgress((all) => ({ ...all, [materialId]: { ...(all[materialId] ?? fresh), ...p } }));
      const stop = (p: Partial<Progress>) => {
        stopped.current.add(materialId);
        set({ ...p, running: false });
      };
      set({ running: true, failedPages: [], error: null });
      let lastDone = startDone;
      let stalls = 0;
      try {
        while (alive.current) {
          const r = await callConvert(examId, materialId);
          if (!r.ok) {
            if (r.reason === "busy") {
              await new Promise((ok) => setTimeout(ok, BUSY_RETRY_MS));
              continue;
            }
            stop({ error: profText.convertErrors[r.reason] ?? profText.convertErrors.error });
            return;
          }
          set({ done: r.done, total: r.total, failedPages: r.failedPages });
          if (r.finished || r.failedPages.length > 0) {
            set({ running: false });
            router.refresh();
            return;
          }
          stalls = r.done > lastDone ? 0 : stalls + 1;
          lastDone = Math.max(lastDone, r.done);
          if (stalls >= STALL_LIMIT) {
            stop({ error: profText.convertStalled });
            router.refresh();
            return;
          }
        }
      } finally {
        running.current.delete(materialId);
      }
    },
    [examId, router],
  );

  // 옮기는 자료가 있는 동안만 설정 데이터를 다시 읽는다 (서버가 채운 converted가 진행 표시에 반영된다).
  const anyRunning = Object.values(progress).some((p) => p.running);
  useEffect(() => {
    if (!anyRunning) return;
    const timer = setInterval(() => router.refresh(), PROGRESS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [anyRunning, router]);

  // 화면을 다시 열었을 때 덜 옮긴 PDF가 있으면 이어 부른다. 앞서 실패한 자료(error)는 [이어서 변환]을 눌러야 다시 한다.
  useEffect(() => {
    if (!editable) return;
    for (const m of materials) {
      if (m.sourceType === "pdf" && m.converted < m.pages && m.error === null && !stopped.current.has(m.id)) void convert(m.id, m.converted);
    }
  }, [editable, materials, convert]);

  // 끌어다 놓은 파일은 파일 선택칸에 넣는다. 그다음은 [올리기]로 고른 파일과 똑같이 처리된다.
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (pending || !fileRef.current) return;
    const file = e.dataTransfer.files[0];
    if (!file || !sourceTypeOf(file.name)) return fail("invalid");
    const picked = new DataTransfer();
    picked.items.add(file);
    fileRef.current.files = picked.files;
    setMessage(null);
  };

  const upload = () => {
    const file = fileRef.current?.files?.[0];
    const type = file ? sourceTypeOf(file.name) : null;
    if (!file || !type) return fail("invalid");
    setMessage(null);
    setStage("sending");
    startTransition(async () => {
      const prepared = await prepareMaterialUploadAction({ examId, fileName: file.name, size: file.size });
      if (!prepared.ok) return fail(prepared.reason);
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      if (!url || !key) return fail("error");
      const storage = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage;
      const { error } = await storage.from(MATERIALS_BUCKET).uploadToSignedUrl(prepared.path, prepared.token, file, { contentType: FORMATS[type].contentType });
      if (error) return fail("upload_failed");
      setStage("checking");
      const registered = await registerMaterialAction({ examId, path: prepared.path, fileName: file.name, kind: "lecture" });
      if (!registered.ok) return fail(registered.reason);
      setMessage({ ok: true, text: profText.uploaded(profText.unitCount[unitOf(type)](registered.pages)) });
      if (fileRef.current) fileRef.current.value = "";
      if (type === "pdf") void convert(registered.materialId, 0);
    });
  };

  const remove = (m: Material) => {
    if (!window.confirm(profText.deleteMaterialConfirm(m.fileName))) return;
    setMessage(null);
    setStage(null);
    startTransition(async () => {
      const r = await deleteMaterialAction({ examId, materialId: m.id });
      if (!r.ok) fail(r.reason);
    });
  };

  return (
    <section className="flex flex-col gap-3 card">
      <h2>{profText.materialsTitle}</h2>
      <p className="text-sm text-zinc-500">{profText.materialsNote}</p>
      <p className="text-xs text-zinc-500">
        {profText.materialsLimits} {profText.materialsImageNote}
      </p>
      {materials.length === 0 ? (
        <p className="text-sm text-zinc-500">{profText.noMaterials}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {materials.map((m) => (
            <li key={m.id} className="flex flex-col gap-2 rounded-md border border-zinc-200 px-3 py-2">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate">
                  <span className="font-medium">{m.fileName}</span>
                  <span className="ml-2 text-zinc-500">{profText.unitCount[unitOf(m.sourceType)](m.pages)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <Link href={`/prof/exams/${examId}/materials/${m.id}`} className="btn btn-secondary btn-sm">
                    {profText.viewText}
                  </Link>
                  {editable && (
                    <button type="button" disabled={pending || progress[m.id]?.running} onClick={() => remove(m)} className="btn btn-danger btn-sm">
                      {profText.deleteMaterial}
                    </button>
                  )}
                </span>
              </div>
              {m.sourceType === "pdf" && <ConvertStatus material={m} progress={progress[m.id]} editable={editable} onResume={() => void convert(m.id, Math.max(m.converted, progress[m.id]?.done ?? 0))} />}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!pending) setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={onDrop}
          className={`flex flex-wrap items-end gap-3 rounded-md border-2 border-dashed p-4 text-sm transition-colors ${
            dragging ? "border-blue-500 bg-blue-50" : "border-zinc-300"
          }`}
        >
          <p className="w-full text-zinc-500">{dragging ? profText.dropActive : profText.dropHint}</p>
          <label className="flex flex-col gap-1">
            <span className="label">{profText.chooseFile}</span>
            <input ref={fileRef} type="file" accept=".pdf,.md,.html,application/pdf,text/markdown,text/html" disabled={pending} className="text-sm" />
          </label>
          <button type="button" disabled={pending} onClick={upload} className="btn btn-primary">
            {pending ? (stage ? profText.uploadStages[stage] : profText.uploading) : profText.upload}
          </button>
        </div>
      )}
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-emerald-700" : "text-red-700"}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}

/** PDF 한 줄의 옮기기 상태: 옮기는 중 n/m · 다 옮김 · 실패한 쪽과 [이어서 변환]. 이 화면에서 부른 결과가 있으면 그것을, 없으면 서버 값을 쓴다. */
function ConvertStatus({ material: m, progress: p, editable, onResume }: { material: Material; progress: Progress | undefined; editable: boolean; onResume: () => void }) {
  // 옮기는 중에는 다시 읽은 서버 값(m.converted)이 마지막 응답보다 앞설 수 있어 큰 쪽을 쓴다.
  const total = p && p.total > 0 ? p.total : m.pages;
  const done = p && p.total > 0 ? Math.max(p.done, p.running ? m.converted : 0) : m.converted;
  if (p?.running) {
    return (
      <div role="status" className="flex items-center gap-3 text-xs text-blue-700">
        <progress value={done} max={total} className="h-1.5 w-40 accent-blue-600" />
        <span>{profText.converting(done, total)}</span>
      </div>
    );
  }
  const failedPages = p?.failedPages ?? [];
  // 이 화면에서 난 오류는 이미 문구로 바꿔 두었고, 서버의 convert_error는 그대로 붙여 보여 준다.
  const ownError = p?.error ?? null;
  const serverError = !p && m.error ? profText.convertFailed(m.error) : null;
  const error = ownError ?? serverError;
  if (done >= total && failedPages.length === 0 && !error) return <p className="text-xs text-emerald-700">{profText.convertDone}</p>;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {failedPages.length > 0 ? (
        <span className="text-red-700">{profText.convertFailedPages(failedPages)}</span>
      ) : error ? (
        <span className="text-red-700">{error}</span>
      ) : (
        <span className="text-zinc-500">{profText.convertWaiting(done, total)}</span>
      )}
      {editable && (
        <button type="button" onClick={onResume} className="btn btn-secondary btn-sm">
          {profText.convertResume}
        </button>
      )}
      {(failedPages.length > 0 || error) && <span className="text-zinc-500">{profText.convertFailHint}</span>}
    </div>
  );
}
