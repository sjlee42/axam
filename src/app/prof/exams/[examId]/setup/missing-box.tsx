import type { Missing } from "@/lib/professor/setup-core";

import { profText } from "../../../text";

/** [선택 완료] 전에 채울 것 (missingForSelection). */
export function MissingBox({ missing }: { missing: Missing[] }) {
  return (
    <section className="card text-sm">
      <h2 className="mb-2">{profText.missingTitle}</h2>
      {missing.length === 0 ? (
        <p className="text-emerald-700">{profText.missingNone}</p>
      ) : (
        <ul className="list-disc pl-5 text-zinc-700">
          {missing.map((m, i) => (
            <li key={i}>{profText.missingLine(m)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
