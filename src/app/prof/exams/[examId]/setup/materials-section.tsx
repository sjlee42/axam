"use client";

import { createClient } from "@supabase/supabase-js";
import { type DragEvent, useRef, useState, useTransition } from "react";

import { MATERIALS_BUCKET } from "@/lib/professor/materials-core";

import { deleteMaterialAction, prepareMaterialUploadAction, registerMaterialAction } from "../../../actions";
import { profText } from "../../../text";

type Material = { id: number; fileName: string; kind: string; pages: number };
type Message = { ok: boolean; text: string } | null;

// 올리기는 두 번 기다린다: ② 파일 보내기, ③ 서버가 받은 파일을 다시 읽어 쪽 수 세기. 지금 어느 쪽인지 버튼에 보인다.

/**
 * 근거 자료 PDF (materials-core). ① 서버가 올릴 자리와 서명을 주면 ② 브라우저가 Storage로 바로 올리고 ③ 서버가 확인해 등록한다.
 * 브라우저의 공개 열쇠는 서명된 자리에 올리는 데만 쓰인다 (버킷은 비공개, 정책 없음).
 */
export function MaterialsSection({ examId, materials, editable }: { examId: number; materials: Material[]; editable: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<Message>(null);
  const [pending, startTransition] = useTransition();
  const [dragging, setDragging] = useState(false);
  const [stage, setStage] = useState<keyof typeof profText.uploadStages | null>(null);

  // 끌어다 놓은 파일은 파일 선택칸에 넣는다. 그다음은 [올리기]로 고른 파일과 똑같이 처리된다.
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (pending || !fileRef.current) return;
    const file = e.dataTransfer.files[0];
    if (!file || !/\.pdf$/i.test(file.name)) return fail("invalid");
    const picked = new DataTransfer();
    picked.items.add(file);
    fileRef.current.files = picked.files;
    setMessage(null);
  };

  const fail = (reason: string) => setMessage({ ok: false, text: profText.materialErrors[reason] ?? profText.materialErrors.error });

  const upload = () => {
    const file = fileRef.current?.files?.[0];
    if (!file) return fail("invalid");
    setMessage(null);
    setStage("sending");
    startTransition(async () => {
      const prepared = await prepareMaterialUploadAction({ examId, fileName: file.name, size: file.size });
      if (!prepared.ok) return fail(prepared.reason);
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      if (!url || !key) return fail("error");
      const storage = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage;
      const { error } = await storage.from(MATERIALS_BUCKET).uploadToSignedUrl(prepared.path, prepared.token, file, { contentType: "application/pdf" });
      if (error) return fail("upload_failed");
      setStage("checking");
      const registered = await registerMaterialAction({ examId, path: prepared.path, fileName: file.name, kind: "lecture" });
      if (!registered.ok) return fail(registered.reason);
      setMessage({ ok: true, text: profText.uploaded(registered.pages) });
      if (fileRef.current) fileRef.current.value = "";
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
      {materials.length === 0 ? (
        <p className="text-sm text-zinc-500">{profText.noMaterials}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {materials.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 rounded-md border border-zinc-200 px-3 py-2">
              <span className="truncate">
                <span className="font-medium">{m.fileName}</span>
                <span className="ml-2 text-zinc-500">{profText.pagesCount(m.pages)}</span>
              </span>
              {editable && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => remove(m)}
                  className="btn btn-danger btn-sm shrink-0"
                >
                  {profText.deleteMaterial}
                </button>
              )}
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
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" disabled={pending} className="text-sm" />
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
