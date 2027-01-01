import { useState } from "react";
import type { Run } from "./App";
import { api, type Code, type Coding, type Snapshot } from "./api";
import { Foldered, NewFolder } from "./Folders";
import { whoseNews } from "./news";
import { NewDot } from "./NewsList";

const COLOURS = ["#c2553d", "#2f7f79", "#b98a1d", "#5a6fb5", "#8a4f8f", "#5d8a3a", "#c06b8b", "#6b6257"];

export const nextColour = (codes: Code[]) => COLOURS[codes.length % COLOURS.length]!;

/** Codes in tree order with their depth: all of them, or one with those underneath it. */
export function flatten(codes: Code[], top?: Code): { code: Code; depth: number }[] {
  const out: { code: Code; depth: number }[] = [];
  const add = (parent: string | null, depth: number) => {
    for (const code of codes) {
      if (code.parent === parent) {
        out.push({ code, depth });
        add(code.id, depth + 1);
      }
    }
  };
  if (top) {
    out.push({ code: top, depth: 0 });
    add(top.id, 1);
  } else {
    add(null, 0);
  }
  return out;
}

export function CodeTree(props: {
  snap: Snapshot;
  codings: Coding[];
  current: string | null;
  run: Run;
  onSnap: (snap: Snapshot) => void;
  onOpen: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const { codes, news } = props.snap;
  const fresh = whoseNews(news.people);
  return (
    <section>
      <div className="section-head">
        <h2>Codes</h2>
        <NewFolder {...props} holds="codes" />
      </div>
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          const added = await props.run(() => api.addCode(name, nextColour(codes), null));
          if (added) {
            setName("");
            props.onSnap(added[1]);
          }
        }}
      >
        <input
          aria-label="New code"
          placeholder="New code"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button disabled={!name.trim()}>Add</button>
      </form>
      <Foldered
        {...props}
        holds="codes"
        items={codes.filter((c) => c.parent === null)}
        isNew={(top) => flatten(codes, top).some(({ code }) => fresh.has(code.id))}
      >
        {(top) =>
          flatten(codes, top).map(({ code, depth }) => (
            <button
              key={code.id}
              className={fresh.has(code.id) ? "is-new" : undefined}
              style={{ marginLeft: depth * 16, width: `calc(100% - ${depth * 16}px)` }}
              aria-current={props.current === code.id ? "true" : undefined}
              onClick={() => props.onOpen(code.id)}
              title={code.definition || undefined}
            >
              <span className="dot" style={{ background: code.colour }} />
              <span className="label">{code.name}</span>
              {fresh.has(code.id) && <NewDot from={fresh.get(code.id)} />}
              <span className="tally">{props.codings.filter((c) => c.code === code.id).length}</span>
            </button>
          ))
        }
      </Foldered>
    </section>
  );
}
