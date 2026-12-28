import { useEffect, useState } from "react";
import type { Handover, Item } from "../src/handover.ts";
import { isCalendarDate } from "../src/time.ts";
import { fetchHandover, hotel, mornings } from "./feed.ts";

type View =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; handover: Handover };

const SECTIONS = [
  { priority: "act", title: "Act now", style: "border-red-600" },
  { priority: "pending", title: "Pending", style: "border-amber-500" },
  { priority: "fyi", title: "For information", style: "border-slate-400" },
] as const;

const STATES = {
  new_tonight: { label: "New tonight", style: "bg-blue-100 text-blue-900" },
  still_open: { label: "Still open", style: "bg-amber-100 text-amber-900" },
  newly_resolved: { label: "Newly resolved", style: "bg-green-100 text-green-900" },
  resolved_earlier: { label: "Resolved earlier", style: "bg-slate-200 text-slate-800" },
};

const formatDay = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });

/** The selected morning lives in the address, so a handover can be bookmarked and shared. */
function morningFromAddress(): string | null {
  const value = new URLSearchParams(location.search).get("morning") ?? "";
  return isCalendarDate(value) ? value : null;
}

function Source({ id, sources }: { id: string; sources: Handover["sources"] }) {
  const source = sources[id];
  if (!source) return null;
  const { timestamp, morning, type, room, guest, status, text } = source;
  const when = timestamp ? timestamp.slice(0, 16).replace("T", " ") : morning ? `night log, shift ending ${morning}` : "night log, no date";
  const details = [when, type, room && `room ${room}`, guest, status && `logged as ${status}`].filter(Boolean).join(" · ");
  return (
    <li className="rounded bg-slate-100 p-3">
      <p className="text-xs text-slate-600">{details}</p>
      <blockquote className="mt-1 text-sm break-words whitespace-pre-wrap">{text}</blockquote>
      <p className="mt-1 font-mono text-xs text-slate-500">{id}</p>
    </li>
  );
}

function ItemCard({ item, sources }: { item: Item; sources: Handover["sources"] }) {
  const state = STATES[item.state];
  return (
    <li className="rounded-lg bg-white p-4 shadow-sm">
      <span className={`rounded px-2 py-0.5 text-xs font-medium ${state.style}`}>{state.label}</span>
      <p className="mt-2 break-words whitespace-pre-wrap">{item.text}</p>
      {item.action && (
        <p className="mt-2 break-words">
          <strong>Suggested:</strong> {item.action}
        </p>
      )}
      {item.flags.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm text-amber-900">
          {item.flags.map((flag, i) => (
            <li key={i}>
              <strong>Check:</strong> {flag}
            </li>
          ))}
        </ul>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm text-blue-800">
          {item.refs.length === 1 ? "Original entry" : `${item.refs.length} original entries`}
        </summary>
        <ul className="mt-2 space-y-2">
          {item.refs.map((id) => (
            <Source key={id} id={id} sources={sources} />
          ))}
        </ul>
      </details>
    </li>
  );
}

function HandoverView({ handover }: { handover: Handover }) {
  const { items, notItems, sources, warnings, morningDate } = handover;
  // Collapse only what is settled and unremarkable: a doubt or an entry from tonight stays in view.
  const isSettled = (i: Item) =>
    i.state === "resolved_earlier" && !i.flags.length && !i.refs.some((id) => sources[id]?.morning === morningDate);
  const earlier = items.filter(isSettled);
  const current = items.filter((i) => !isSettled(i));
  return (
    <>
      <h2 className="text-xl font-semibold">
        {formatDay(morningDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
      </h2>
      {warnings.length > 0 && (
        <ul role="alert" className="mt-4 space-y-1 rounded-lg border border-amber-500 bg-amber-50 p-4">
          {warnings.map((warning, i) => (
            <li key={i}>{warning}</li>
          ))}
        </ul>
      )}
      {items.length === 0 && <p className="mt-4">No items to show. This does not confirm that the night was quiet.</p>}
      {SECTIONS.map(({ priority, title, style }) => {
        const matching = current.filter((i) => i.priority === priority);
        if (!matching.length) return null;
        return (
          <section key={priority} className={`mt-6 border-l-4 pl-4 ${style}`}>
            <h3 className="text-lg font-semibold">
              {title} ({matching.length})
            </h3>
            <ul className="mt-3 space-y-3">
              {matching.map((item) => (
                <ItemCard key={item.refs.join() + item.text} item={item} sources={sources} />
              ))}
            </ul>
          </section>
        );
      })}
      {earlier.length > 0 && (
        <details className="mt-8">
          <summary className="cursor-pointer font-medium">Resolved on earlier nights ({earlier.length})</summary>
          <ul className="mt-3 space-y-3">
            {earlier.map((item) => (
              <ItemCard key={item.refs.join() + item.text} item={item} sources={sources} />
            ))}
          </ul>
        </details>
      )}
      {notItems.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer font-medium">Log text not used in any item ({notItems.length})</summary>
          <ul className="mt-3 space-y-2">
            {notItems.map((id) => (
              <Source key={id} id={id} sources={sources} />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function App() {
  // `attempt` makes choosing the same morning again, or retrying, a new request.
  const [selected, setSelected] = useState(() => ({ morning: morningFromAddress(), attempt: 0 }));
  const [view, setView] = useState<View>({ status: "idle" });
  const { morning } = selected;

  useEffect(() => {
    if (!morning) return;
    const controller = new AbortController();
    setView({ status: "loading" });
    fetchHandover(morning, controller.signal).then(
      (handover) => !controller.signal.aborted && setView({ status: "ready", handover }),
      (error: unknown) =>
        !controller.signal.aborted &&
        setView({ status: "failed", message: error instanceof TypeError ? "The server could not be reached." : (error as Error).message }),
    );
    // A slower answer for a previous morning must never replace the current one.
    return () => controller.abort();
  }, [selected]);

  const choose = (next: string) => {
    history.replaceState(null, "", `?morning=${next}`);
    setSelected((s) => ({ morning: next, attempt: s.attempt + 1 }));
  };

  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <h1 className="text-2xl font-bold">Night-shift handover</h1>
      <p className="text-slate-600">{hotel.name}</p>

      <nav aria-label="Handover morning" className="my-6 flex flex-wrap items-center gap-2">
        {mornings.map((day) => (
          <button
            key={day}
            type="button"
            aria-pressed={day === morning}
            onClick={() => choose(day)}
            className="cursor-pointer rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100 aria-pressed:border-blue-800 aria-pressed:bg-blue-800 aria-pressed:text-white"
          >
            {formatDay(day, { weekday: "short", day: "numeric", month: "short" })}
          </button>
        ))}
        <form
          className="flex items-center gap-2 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            const value = String(new FormData(event.currentTarget).get("morning"));
            if (isCalendarDate(value)) choose(value);
          }}
        >
          <label htmlFor="morning">Other date</label>
          <input id="morning" name="morning" type="date" required className="rounded border border-slate-300 bg-white px-2 py-1.5" />
          <button type="submit" className="cursor-pointer rounded border border-slate-300 bg-white px-3 py-2 hover:bg-slate-100">
            Show
          </button>
        </form>
      </nav>

      <div aria-live="polite" aria-busy={view.status === "loading"}>
        {view.status === "idle" && <p>Choose a morning to see its handover.</p>}
        {view.status === "loading" && (
          <p className="flex items-center gap-3">
            <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-slate-300 border-t-blue-800" />
            Preparing the handover. This can take a minute or two.
          </p>
        )}
        {view.status === "failed" && (
          <div role="alert" className="rounded-lg border border-red-600 bg-red-50 p-4">
            <p className="font-semibold">The handover could not be loaded.</p>
            <p className="mt-1 break-words">{view.message}</p>
            <button type="button" onClick={() => choose(morning!)} className="mt-3 cursor-pointer rounded bg-red-700 px-4 py-2 text-white hover:bg-red-800">
              Try again
            </button>
          </div>
        )}
        {view.status === "ready" && <HandoverView handover={view.handover} />}
      </div>
    </main>
  );
}
