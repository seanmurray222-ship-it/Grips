import { ACTS, ACT_ORDER } from "../defaults";
import { fmtDate, shortDate } from "../logic/dates";
import {
  activeN,
  carriedIn,
  carriedOut,
  climbFor,
  dayLabel,
  guideFor,
  isDoneN,
  isRestWeek,
  itemsFor,
  noteFor,
  programInfo,
  recentStats,
  seq,
  seqLen,
  todayEntry,
  type ProgramInfo,
} from "../logic/plan";
import { state, today } from "../store";
import type { Activity } from "../types";
import { esc } from "./common";

export function programLabel(info: ProgramInfo | null): string {
  if (!info) return "";
  if (info.phase === "before") return "Program starts " + fmtDate(state.data.settings.program.start);
  const base = info.restWeek ? `Block ${info.blockNo} rest week` : `Block ${info.blockNo}, week ${info.week} of ${info.block}`;
  return info.phase === "after" ? base + ", past end date" : base;
}

function programCard(): string {
  const d = state.data, t = today();
  const P = d.settings.program, info = programInfo(d, activeN(d, t), t);
  if (state.editProgram)
    return `
  <form class="form" id="progForm">
    <div class="grid">
      <label class="f">Start date<input type="date" name="start" value="${esc(P.start || t)}" required></label>
      <label class="f">Target end date<input type="date" name="end" value="${esc(P.end || "")}"></label>
    </div>
    <div class="grid">
      <label class="f">Training weeks per block<input name="block" value="${P.block}" inputmode="numeric"></label>
      <label class="f">Rest weeks after each block<input name="rest" value="${P.rest}" inputmode="numeric"></label>
    </div>
    <p class="small muted" style="margin:0">A week is one pass through your ${seqLen(d)}-day rotation, counted from the start date. Missed days don’t count, so a week can run longer than 7 calendar days. The grippers continue through rest weeks.</p>
    <div class="row2">
      <button type="button" class="btn" data-action="prog-cancel">Cancel</button>
      <button type="submit" class="btn primary">Save program</button>
    </div>
    ${P.start ? `<button type="button" class="btn danger" data-action="prog-clear">Remove program dates</button>` : ""}
  </form>`;
  if (!P.start)
    return `<div class="prog"><div><b>No program dates set</b><div class="small muted">Set a start date to train in blocks with rest weeks.</div></div><button class="btn" data-action="prog-edit">Set dates</button></div>`;
  return `<div class="prog"><div><b>${esc(programLabel(info))}</b>
    <div class="small muted">From ${fmtDate(P.start)}${P.end ? ", target end " + fmtDate(P.end) : ""} · ${P.block} weeks on, ${P.rest} off (grippers continue)</div></div>
    <button class="btn" data-action="prog-edit">Edit</button></div>`;
}

/** A session chip. Tapping it opens the session page (what it includes, done tick, note). */
function chipFor(n: number, a: Activity): string {
  const d = state.data;
  const on = isDoneN(d, n, a, today()), ci = carriedIn(d, n, a), note = !!noteFor(d, n, a);
  const name = ACTS[climbFor(d, n, a)].label;
  const label = `${on ? "✓ " : ""}${ci ? "↪ " : ""}${name}${note ? ` <span class="chip-note" aria-hidden="true">✎</span>` : ""}`;
  const desc = [on ? "done" : "", ci ? `pushed from ${dayLabel(d, ci.from)}` : "", note ? "has a note" : ""].filter(Boolean).join(", ");
  return `<button class="dchip${on ? " on" : ""}${ci ? " moved" : ""}" data-action="open-session" data-n="${n}" data-a="${a}" aria-label="${name}, ${dayLabel(d, n)}${desc ? ", " + desc : ""}. Open session.">${label}</button>`;
}

/** The day name on the left of a Plan row. Tapping it opens that day's checklist. */
function dayButton(n: number, name: string, when: string): string {
  return `<button class="dname" data-action="open-day" data-n="${n}" aria-label="${esc(name)}, ${esc(when)}. Open the day to tick off its sessions."><b>${esc(name)}</b><span>${esc(when)}</span><span class="dgo" aria-hidden="true">Open ›</span></button>`;
}

export function viewPlan(): string {
  const d = state.data, t = today();
  const e = todayEntry(d, t), n0 = activeN(d, t), st = recentStats(d, t);
  let body: string;
  if (state.editPlan) {
    const S = seq(d);
    body = `<p class="small muted">Your rotation repeats in this order. Use the arrows to reorder days, and tap a session to add or remove it. A day with nothing on it is a planned rest day.</p>
    <ul class="week">${S.map((items, i) => {
      const cur = new Set(items);
      return `<li class="day edit"><div class="dname"><b>Day ${i + 1}</b>
        <span class="reorder"><button data-action="seq-up" data-i="${i}" aria-label="Move Day ${i + 1} earlier" ${i === 0 ? "disabled" : ""}>↑</button><button data-action="seq-down" data-i="${i}" aria-label="Move Day ${i + 1} later" ${i === S.length - 1 ? "disabled" : ""}>↓</button></span></div>
        <div><div class="pchips">${ACT_ORDER.map((a) => `<button class="pchip" data-action="seq-toggle" data-i="${i}" data-a="${a}" aria-pressed="${cur.has(a)}">${ACTS[a].label}</button>`).join("")}</div>
        ${S.length > 1 ? `<button class="linkbtn" data-action="seq-remove" data-i="${i}">Remove Day ${i + 1}</button>` : ""}</div></li>`;
    }).join("")}</ul>
    <div class="row2" style="margin-top:12px"><button class="btn" data-action="seq-add">Add a day</button><button class="btn" data-action="plan-reset">Restore suggested plan</button></div>`;
  } else {
    const startN = e ? n0 + 1 : n0;
    const up = Array.from({ length: Math.min(7, Math.max(seqLen(d), 3)) }, (_, i) => startN + i)
      .map((n, i) => {
        const items = itemsFor(d, n, t), outs = carriedOut(d, n), rw = isRestWeek(d, n, t);
        const when = i === 0 ? (e ? "Next" : "Today") : "Then";
        let b = items.length
          ? `<div class="dchips">${rw ? `<span class="small muted" style="align-self:center">Rest week:</span>` : ""}${items.map((a) => chipFor(n, a)).join("")}</div>`
          : `<p class="small muted" style="margin:4px 0 0">${rw ? "Rest week" : "Rest"}</p>`;
        if (outs.length)
          b += `<p class="small muted" style="margin:6px 0 0">${outs.map((c) => `${ACTS[c.a] ? ACTS[c.a].label : c.a} → ${dayLabel(d, c.to)}`).join(", ")}</p>`;
        return `<li class="day${i === 0 && !e ? " today" : ""}">${dayButton(n, dayLabel(d, n), when)}<div>${b}</div></li>`;
      })
      .join("");
    const recent = d.track.days
      .slice(-5)
      .reverse()
      .map((x) => {
        const its = itemsFor(d, x.n, t);
        return `<li class="day">${dayButton(x.n, `Day ${x.idx + 1}`, shortDate(x.date))}
      <div>${its.length ? `<div class="dchips">${its.map((a) => chipFor(x.n, a)).join("")}</div>` : `<p class="small muted" style="margin:4px 0 0">Rest</p>`}</div></li>`;
      })
      .join("");
    body = `${programCard()}
    ${st.days ? `<p class="adh"><b>${st.planned ? Math.round((st.done / st.planned) * 100) : 100}%</b> <span class="muted">Last 7 days: ${st.days} training day${st.days === 1 ? "" : "s"} finished, ${st.done} of ${st.planned} sessions done.</span></p>` : ""}
    <h2 style="margin-top:6px">Up next</h2>
    <p class="small muted" style="margin:-4px 0 10px">The rotation only moves forward when you finish a day, so missed days never pile up. Tap a day to tick off its sessions, or a session to see what it includes, add a note or push it.</p>
    <ul class="week">${up}</ul>
    ${recent ? `<h2>Recent</h2><ul class="week">${recent}</ul>` : ""}`;
  }
  return `
  <div class="top"><h1 class="page">Plan</h1>
    <button class="btn" data-action="plan-edit">${state.editPlan ? "Done editing" : "Edit rotation"}</button></div>
  ${body}
  <h2>What each session includes</h2>
  <dl class="guide">
    ${ACT_ORDER.map((a) => `<dt>${ACTS[a].label}</dt><dd>${esc(guideFor(state.data.settings, a))}</dd>`).join("")}
  </dl>`;
}
