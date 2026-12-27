import { blocks, type Names } from "./links";

/** The text of an interpretation, to read only. */
export function ReadText(props: { text: string; names: Names }) {
  const shown = blocks(props.text, props.names);
  if (shown.length === 0) return <p className="hint">It was still empty.</p>;
  return (
    <div className="read-text">
      {shown.map((block, i) => {
        const lines = block.lines.map((line, n) => <p key={n}>{line}</p>);
        return block.quote ? <blockquote key={i}>{lines}</blockquote> : <div key={i}>{lines}</div>;
      })}
    </div>
  );
}
