import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { api, type Snapshot } from "./api";
import { shownVersion } from "./Decisions";
import { toCodePoints } from "./offsets";
import { around, find, fold, shownText, type Folded, type Hit } from "./finding";

interface Place {
  text: string;
  hit: Hit;
  open: () => void;
}
interface Found {
  id: string;
  title: string;
  places: Place[];
}

/** So many places are shown at first for each thing. */
const FEW = 3;
/** So many sources are read together. */
const AT_ONCE = 15;

/** A search field, with what it found instead of the list below it. */
export function Search(props: {
  snap: Snapshot;
  field: RefObject<HTMLInputElement | null>;
  onOpenSource: (id: string, start?: number, end?: number) => void;
  onOpenDraft: (id: string) => void;
  /** Where something is in the text, as it is stored. */
  onOpenInterpretation: (id: string, hit?: Hit) => void;
  onOpenPassage: (source: string, start: number, coder: string) => void;
  onOpenCode: (id: string) => void;
  children: ReactNode;
}) {
  const { snap } = props;
  const [query, setQuery] = useState("");
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const wanted = useDeferredValue(fold(query).text.trim());
  const searching = wanted.length > 1;

  // Texts of sources never change, so each is read once, when it is first needed. A few
  // at a time: what was found shows early, without searching everything again for each.
  const missing = searching
    ? snap.sources.filter((s) => !(s.id in texts) && !unreadable.includes(s.id)).slice(0, AT_ONCE).map((s) => s.id).join()
    : "";
  useEffect(() => {
    if (!missing) return;
    let current = true;
    const ids = missing.split(",");
    void Promise.all(ids.map((id) => api.sourceText(id).catch(() => null))).then((read) => {
      if (!current) return;
      const got = ids.map((id, i) => [id, read[i]] as const);
      setTexts((all) => ({ ...all, ...Object.fromEntries(got.flatMap(([id, text]) => (text == null ? [] : [[id, text]]))) }));
      const failed = got.flatMap(([id, text]) => (text == null ? [id] : []));
      if (failed.length) setUnreadable((all) => [...all, ...failed]);
    });
    return () => {
      current = false;
    };
  }, [missing]);

  // Getting a text ready takes far longer than searching it.
  const ready = useRef(new Map<string, { text: string; folded: Folded }>());
  const groups = useMemo(() => {
    if (!searching) return [];
    const look = (key: string, text: string) => {
      let known = ready.current.get(key);
      if (known?.text !== text) ready.current.set(key, (known = { text, folded: fold(text) }));
      return find(text, known!.folded, wanted);
    };
    const places = (key: string, text: string, open: (hit: Hit) => void): Place[] =>
      look(key, text).map((hit) => ({ text, hit, open: () => open(hit) }));
    const named = (id: string, title: string, inside: Place[]): Found[] =>
      inside.length || look(`title ${id}`, title).length ? [{ id, title, places: inside }] : [];

    const source = (s: Snapshot["sources"][number]) =>
      named(s.id, s.title, places(s.id, texts[s.id] ?? "", ({ start, end }) => {
        const text = texts[s.id]!;
        props.onOpenSource(s.id, toCodePoints(text, start), toCodePoints(text, end));
      }));
    return [
      { what: "Sources", open: props.onOpenSource, found: snap.sources.filter((s) => !s.note).flatMap(source) },
      { what: "Field notes", open: props.onOpenSource, found: snap.sources.filter((s) => s.note).flatMap(source) },
      {
        what: "Unfinished field notes",
        open: props.onOpenDraft,
        found: snap.drafts.flatMap((d) =>
          named(d.id, d.title.trim() || "Untitled", places(d.id, `${d.place}\n${d.text}`, () => props.onOpenDraft(d.id))),
        ),
      },
      {
        what: "Interpretations",
        open: props.onOpenInterpretation,
        found: snap.interpretations.flatMap((i) => {
          const { shown, stored } = shownText(shownVersion(i, snap).text, snap);
          return named(i.id, i.title, [
            ...places(i.id, shown, (hit) => props.onOpenInterpretation(i.id, stored(hit))),
            // Why a passage was linked to it.
            ...snap.evidence
              .filter((e) => e.interpretation === i.id && e.why)
              .flatMap((e) => places(e.id, e.why, () => props.onOpenPassage(e.source, e.start, e.coder))),
          ]);
        }),
      },
      {
        what: "Codes",
        open: props.onOpenCode,
        found: snap.codes.flatMap((c) => named(c.id, c.name, places(c.id, c.definition, () => props.onOpenCode(c.id)))),
      },
    ].filter((g) => g.found.length);
    // What opens things is new every time, but always does the same.
  }, [wanted, searching, snap, texts]);

  return (
    <>
      <input
        ref={props.field}
        id="search"
        type="search"
        aria-label="Search the project"
        placeholder="Search the project"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setQuery("")}
      />
      {!searching ? (
        props.children
      ) : (
        <div id="results">
          <p className="hint" role="status">
            {missing
              ? "Reading the sources…"
              : groups.length === 0
                ? "Nothing found. Scans, pictures, headers and footers aren't searched."
                : null}
          </p>
          {unreadable.length > 0 && <p className="error">{unreadable.length} of the sources couldn't be read.</p>}
          {groups.map((g) => (
            <section key={g.what} aria-label={g.what}>
              <h2>{g.what}</h2>
              <ul>
                {g.found.map((f) => (
                  <Result key={`${f.id} ${wanted}`} found={f} onOpen={() => g.open(f.id)} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

function Result({ found, onOpen }: { found: Found; onOpen: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? found.places : found.places.slice(0, FEW);
  return (
    <li>
      <button className="found-in" title={found.title} onClick={onOpen}>
        <span className="label">{found.title}</span>
        {found.places.length > 1 && <span className="tally">{found.places.length}</span>}
      </button>
      {shown.map((p, i) => {
        const { before, words, after } = around(p.text, p.hit);
        return (
          <button key={i} className="place" onClick={p.open}>
            <span>
              {before}
              <mark>{words}</mark>
              {after}
            </span>
          </button>
        );
      })}
      {shown.length < found.places.length && (
        <button className="more" onClick={() => setAll(true)}>
          Show {found.places.length - shown.length} more
        </button>
      )}
    </li>
  );
}
