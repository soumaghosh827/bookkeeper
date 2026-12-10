import { IMPORT_CASES, caseLabel, type CaseCode } from "@shared/importCases";

/** Small code badge, e.g. [A03]. Users can quote it. */
export default function CaseTag({ code }: { code: CaseCode }) {
  return (
    <span className="case-tag" title={IMPORT_CASES[code].fix}>
      {caseLabel(code)}
    </span>
  );
}

const FAMILY_CODE: Record<string, string> = {
  ROW: "R",
  ACC: "A",
  TXN: "T",
  FILE: "F",
};

/** A reason such as "ROW-03 Account number required": the code becomes a pill, the words stay plain. */
export function CaseText({ text }: { text: string }) {
  return (
    <>
      {text.split("; ").map((part, i) => {
        const m = /^(ROW|ACC|TXN|FILE)-(\d{2}) (.*)$/.exec(part);
        if (!m) return <span key={i} style={{ display: "block" }}>{part}</span>;
        const code = `${FAMILY_CODE[m[1]]}${m[2]}` as CaseCode;
        return (
          <span key={i} style={{ display: "block" }}>
            <span className="case-tag" title={IMPORT_CASES[code]?.fix}>
              {m[1]}-{m[2]}
            </span>{" "}
            {m[3]}
          </span>
        );
      })}
    </>
  );
}