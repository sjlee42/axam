"use client";

import { createClient } from "@supabase/supabase-js";
import { useRef, useState, useTransition } from "react";

import { MATERIAL_KINDS, MATERIALS_BUCKET, type MaterialKind } from "@/lib/professor/materials-core";

import { deleteMaterialAction, prepareMaterialUploadAction, registerMaterialAction } from "../../../actions";
import { profText } from "../../../text";

type Material = { id: number; fileName: string; kind: string; pages: number };
type Message = { ok: boolean; text: string } | null;

/**
 * 근거 자료 PDF (materials-core). ① 서버가 올릴 자리와 서명을 주면 ② 브라우저가 Storage로 바로 올리고 ③ 서버가 확인해 등록한다.
 * 브라우저의 공개 열쇠는 서명된 자리에 올리는 데만 쓰인다 (버킷은 비공개, 정책 없음).
 */
export function MaterialsSection({ examId, materials, editable }: { examId: number; materials: Material[]; editable: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<MaterialKind>("lecture");
  const [message, setMessage] = useState<Message>(null);
  const [pending, startTransition] = useTransition();

  const fail = (reason: string) => setMessage({ ok: false, text: profText.materialErrors[reason] ?? profText.materialErrors.error });

  const upload = () => {
    const file = fileRef.current?.files?.[0];
    if (!file) return fail("invalid");
    setMessage(null);
    startTransition(async () => {
      const prepared = await prepareMaterialUploadAction({ examId, fileName: file.name, size: file.size });
      if (!prepared.ok) return fail(prepared.reason);
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      if (!url || !key) return fail("error");
      const storage = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage;
      const { error } = await storage.from(MATERIALS_BUCKET).uploadToSignedUrl(prepared.path, prepared.token, file, { contentType: "application/pdf" });
      if (error) return fail("upload_failed");
      const registered = await registerMaterialAction({ examId, path: prepared.path, fileName: file.name, kind });
      if (!registered.ok) return fail(registered.reason);
      setMessage({ ok: true, text: profText.uploaded(registered.pages) });
      if (fileRef.current) fileRef.current.value = "";
    });
  };

  const remove = (m: Material) => {
    if (!window.confirm(profText.deleteMaterialConfirm(m.fileName))) return;
    setMessage(null);
    startTransition(async () => {
      const r = await deleteMaterialAction({ examId, materialId: m.id });
      if (!r.ok) fail(r.reason);
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-5">
      <h2 className="font-semibold">{profText.materialsTitle}</h2>
      <p className="text-sm text-zinc-500">{profText.materialsNote}</p>
      {materials.length === 0 ? (
        <p className="text-sm text-zinc-500">{profText.noMaterials}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {materials.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 rounded-md border border-zinc-200 px-3 py-2">
              <span className="truncate">
                <span className="font-medium">{m.fileName}</span>
                <span className="ml-2 text-zinc-500">
                  {profText.materialKinds[m.kind] ?? m.kind} · {profText.pagesCount(m.pages)}
                </span>
              </span>
              {editable && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => remove(m)}
                  className="shrink-0 rounded-md border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-100 disabled:opacity-40"
                >
                  {profText.deleteMaterial}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="font-medium text-zinc-700">{profText.chooseFile}</span>
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" disabled={pending} className="text-sm" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium text-zinc-700">{profText.kindLabel}</span>
            <select value={kind} disabled={pending} onChange={(e) => setKind(e.target.value as MaterialKind)} className="rounded-md border border-zinc-300 bg-white px-2 py-1.5">
              {MATERIAL_KINDS.map((k) => (
                <option key={k} value={k}>
                  {profText.materialKinds[k]}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={pending} onClick={upload} className="rounded-md bg-zinc-900 px-4 py-1.5 font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {pending ? profText.uploading : profText.upload}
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
