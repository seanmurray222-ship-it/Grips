import { ACTS } from "../defaults";
import { shortDate } from "../logic/dates";
import { carriedOut, dayLabel, entryN, isDoneN, isRestWeek, itemsFor, programInfo } from "../logic/plan";
import { state, today } from "../store";
import { esc } from "./common";
import { programLabel } from "./plan";
import { dayKind } from "./session";
import { planItem } from "./today";

/** One training day's checklist, opened from Plan. Every session can be ticked, even on days still to come. */
export function viewDay(n: number): string {
  const d = state.data, t = today();
  const kind = dayKind(n);
  const e = entryN(d, n);
  const when = kind === "finished" && e ? `Finished ${shortDate(e.date)}` : kind === "current" ? "Today" : "Coming up";
  const items = itemsFor(d, n, t);
  const rest = isRestWeek(d, n, t);
  const info = programInfo(d, n, t);
  const done = items.filter((a) => isDoneN(d, n, a, t)).length;
  const outs = carriedOut(d, n);
  const hint =
    kind === "future"
      ? "Done something early? Tick it off now and it stays ticked when this day comes up. The rotation still moves on when you finish the day on Today."
      : kind === "finished"
        ? "This day is finished. You can still tick sessions you forgot."
        : "Today’s sessions. Finish the day on Today when you’re done.";
  const list = items.length
    ? `<ul class="checks">${items.map((a) => planItem(n, a, kind !== "finished")).join("")}</ul>`
    : `<p class="small muted" style="margin:0">${rest ? "Rest week: nothing planned." : "Rest day in the rotation."}</p>`;
  return `
  <div class="top sess-top">
    <button class="btn" data-action="day-close" aria-label="Back to Plan">← Plan</button>
    <span class="small muted">${when}</span>
  </div>
  <h1 class="page">${dayLabel(d, n)}</h1>
  <p class="muted" style="margin:4px 0 14px">${[when, info ? programLabel(info) : "", items.length ? `${done} of ${items.length} done` : ""].filter(Boolean).map(esc).join(" · ")}</p>
  <section class="plan-today${rest ? " rest" : ""}" aria-label="${dayLabel(d, n)} sessions">
    ${list}
    ${outs.length ? `<p class="small muted" style="margin:10px 0 0">${outs.map((c) => `${ACTS[c.a] ? ACTS[c.a].label : c.a} pushed to ${dayLabel(d, c.to)}.`).join(" ")}</p>` : ""}
  </section>
  <p class="small muted">${hint}</p>`;
}
