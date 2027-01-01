import type { NewsItem, Snapshot } from "./api";
import { names } from "./news";
import { ago, Menu } from "./ui";

/** Points out that there is something new. */
export function NewDot({ from }: { from?: string }) {
  const label = from ? `New from ${from}` : "New";
  return <span className="new-dot" role="img" aria-label={label} title={label} />;
}

/** What colleagues did since one last looked. Only there when there is something. */
export function NewsList(props: {
  snap: Snapshot;
  onOpen: (item: NewsItem) => void;
  /** The list was closed, so what it says was read. */
  onRead: () => void;
  onSeeAll: () => void;
}) {
  const { people } = props.snap.news;
  if (people.length === 0) return null;
  const who = names(people.map((p) => p.name));
  return (
    <Menu
      id="news"
      name={`New from ${who}`}
      onClosed={props.onRead}
      label={
        <>
          <span className="new-dot" />
          New<span className="from"> from {who}</span>
        </>
      }
    >
      <h2>New since you last looked</h2>
      <div className="news-people">
        {people.map((from) => (
          <section key={from.person} aria-label={from.name}>
            <h3>
              {from.name} <small>· {ago(from.at)}</small>
            </h3>
            {from.messages.map((text, i) => (
              <q key={i}>{text}</q>
            ))}
            {from.joined && <p>Joined the project</p>}
            <ul>
              {from.items.map((item) => {
                const words = (
                  <span>
                    <strong>{item.name}</strong>
                    <small>{item.what}</small>
                  </span>
                );
                return (
                  <li key={item.id}>
                    {item.gone ? <div>{words}</div> : <button onClick={() => props.onOpen(item)}>{words}</button>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <footer>
        <small>Opening something marks it as seen.</small>
        <button id="see-all" onClick={props.onSeeAll}>
          Mark all as seen
        </button>
      </footer>
    </Menu>
  );
}
