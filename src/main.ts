import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow-condensed/latin-500.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "./styles.css";

import { ACTS, DEFAULT_SEQ, DEFAULT_SETTINGS, clone, isActivity } from "./defaults";
import { fmtDate } from "./logic/dates";
import { gOf } from "./logic/curve";
import { ImportError, buildExport, parseImport, readSessionFields, uid, updateSession } from "./logic/data";
import * as plan from "./logic/plan";
import {
  load,
  replaceAll,
  requestPersist,
  saveMeta,
  saveSessions,
  saveSettings,
  saveTrack,
  setErrorHandler,
  state,
  today,
  writePref,
  type View,
} from "./store";
import type { Activity, Gripper, Hand } from "./types";
import { ask, askOpen, closeAsk, notify } from "./ui/ask";
import { esc, gInfo, plural } from "./ui/common";
import { viewCurve } from "./ui/curve";
import { viewLog } from "./ui/log";
import { viewPlan } from "./ui/plan";
import { viewDay } from "./ui/day";
import { viewSession } from "./ui/session";
import { viewSettings } from "./ui/settings";
import { T, closeTimer, onVisible, openTimer, setRerender, stepWeight, tDrop, tSave, tSkip, tStart } from "./ui/timer";
import { viewToday } from "./ui/today";

const app = document.getElementById("app")!;
const UPDATE_BANNER = `<div class="notice update" role="status"><span>A new version of the app is ready.</span><button class="btn primary" data-action="reload-app">Update now</button></div>`;

let renderedDay = "";
function render() {
  renderedDay = today();
  document.body.dataset.gripper = state.gripper;
  let top = "";
  if (state.error) top += `<div class="notice err" role="alert">${esc(state.error)}</div>`;
  if (state.updateReady) top += UPDATE_BANNER;
  if (!state.loaded) {
    app.innerHTML = top + `<div class="empty-state">Loading your log…</div>`;
    updateTabs();
    return;
  }
  const v = state.session
    ? viewSession(state.session.n, state.session.a, state.dayView !== null ? plan.dayLabel(D(), state.dayView) : state.view === "today" ? "Today" : "Plan")
    : state.dayView !== null
      ? viewDay(state.dayView)
      : state.view === "log" ? viewLog() : state.view === "curve" ? viewCurve() : state.view === "plan" ? viewPlan() : state.view === "settings" ? viewSettings() : viewToday();
  app.innerHTML = top + v;
  updateTabs();
}
function updateTabs() {
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => {
    if (b.dataset.view === state.view) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
}
setRerender(render);
setErrorHandler(render);

/* ---------- Track changes ---------- */
const D = () => state.data;
function setTrack(t: typeof state.data.track) {
  state.data.track = t;
  void saveTrack();
  render();
}
function setSeq(s: typeof state.data.settings.seq) {
  state.data.settings.seq = s;
  void saveSettings();
  render();
}

/* ---------- Export / Import ---------- */
function doExport() {
  const body = JSON.stringify(buildExport(D()), null, 1);
  const blob = new Blob([body], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `open-grips-${today()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  state.meta.lastExport = Date.now();
  void saveMeta();
  render();
}

async function doImport(file: File) {
  let parsed;
  try {
    parsed = parseImport(await file.text());
  } catch (e) {
    notify(e instanceof ImportError ? e.message : "That file couldn’t be read.");
    return;
  }
  const cur = D().sessions.length;
  const msg = `Replace ${cur ? plural(cur, "session") + " and your settings" : "everything on this device"} with ${plural(parsed.sessions.length, "session")}, settings and plan progress from ${file.name}?`;
  ask(msg, "Replace", async () => {
    await replaceAll(parsed);
    state.hand = "LH";
    state.editPlan = state.editProgram = state.showForm = false;
    state.editSession = null;
    closePages();
    render();
    notify(`Imported ${plural(parsed.sessions.length, "session")}, ${plural(parsed.track.days.length, "finished training day")} and your rotation.`);
  }, cur > 0);
}

/* ---------- Session page (opened from Today or Plan) ---------- */
/*
 * Opening a session pushes a history entry, so Android's back gesture returns to the Plan list
 * or Today instead of leaving the app. Notes save as you type (debounced) and whenever you leave the page.
 */
let listScrollY = 0;
let pendingNote: { n: number; a: Activity; text: string } | null = null;
let noteTimer = 0;

function setNoteStatus(text: string) {
  const el = document.getElementById("noteStatus");
  if (el) el.textContent = text;
}
function flushNote() {
  clearTimeout(noteTimer);
  if (!pendingNote) return;
  const { n, a, text } = pendingNote;
  pendingNote = null;
  if (plan.noteFor(D(), n, a) === text) return;
  state.data.track = plan.setNote(D(), n, a, text);
  void saveTrack().then(() => setNoteStatus(state.error ? "" : "Saved"));
}
/*
 * Page stack: tab list → (day page) → (session page). Each page pushes a history entry so the
 * back gesture steps out one page at a time.
 */
let dayScrollY = 0;
let ignorePop = false;
const pageDepth = () => (state.session ? 1 : 0) + (state.dayView !== null ? 1 : 0);
/** Step history back by `k` of our own entries without the popstate handler closing anything else. */
function popOwn(k: number) {
  if (k > 0 && history.state && history.state.og) {
    ignorePop = true;
    history.go(-k);
  }
}

function openSession(n: number, a: Activity) {
  flushNote();
  if (state.dayView !== null) dayScrollY = window.scrollY;
  else listScrollY = window.scrollY;
  state.session = { n, a };
  state.editGuide = false;
  history.pushState({ og: "session" }, "");
  render();
  window.scrollTo(0, 0);
}
/** Leave the session page. `viaHistory` is true when the back gesture already popped our entry. */
function closeSession(viaHistory = false) {
  flushNote();
  if (!state.session) return;
  state.session = null;
  state.editGuide = false;
  if (!viaHistory) popOwn(1);
  render();
  window.scrollTo(0, state.dayView !== null ? dayScrollY : listScrollY);
}
function openDay(n: number) {
  flushNote();
  listScrollY = window.scrollY;
  state.dayView = n;
  history.pushState({ og: "day" }, "");
  render();
  window.scrollTo(0, 0);
}
function closeDay(viaHistory = false) {
  if (state.dayView === null) return;
  state.dayView = null;
  if (!viaHistory) popOwn(1);
  render();
  window.scrollTo(0, listScrollY);
}
/** Close every open page (used when switching tabs or importing). */
function closePages() {
  flushNote();
  const k = pageDepth();
  state.session = null;
  state.dayView = null;
  state.editGuide = false;
  popOwn(k);
}
window.addEventListener("popstate", () => {
  if (ignorePop) {
    ignorePop = false;
    return;
  }
  if (state.session) closeSession(true);
  else if (state.dayView !== null) closeDay(true);
});
// A reload keeps the history entries but not the open pages; drop the marker so Back behaves normally.
if (history.state && history.state.og) history.replaceState(null, "");

/* ---------- Events ---------- */
document.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  if (target.id === "askOk") return closeAsk(true);
  if (target.id === "askCancel" || target.id === "ask") return closeAsk(false);
  const tab = target.closest<HTMLButtonElement>(".tabs button");
  if (tab) {
    closePages();
    state.view = tab.dataset.view as View;
    state.showForm = false;
    state.editSession = null;
    render();
    window.scrollTo(0, 0);
    return;
  }
  const el = target.closest<HTMLElement>("[data-action]");
  if (!el) return;
  const a = el.dataset.action!;
  const n = Number(el.dataset.n), act = el.dataset.a, t = today();
  switch (a) {
    case "gripper":
      state.gripper = el.dataset.g as Gripper;
      writePref("og-gripper", state.gripper);
      return render();
    case "hand":
      state.hand = el.dataset.hand as Hand;
      return render();
    case "curve-hand":
      state.curveHand = el.dataset.hand as Hand;
      return render();
    case "log-filter":
      state.logFilter = el.dataset.g as "all" | Gripper;
      return render();
    case "check":
      if (isActivity(act)) setTrack(plan.toggleCheck(D(), n, act));
      return;
    case "plan-edit":
      state.editPlan = !state.editPlan;
      return render();
    case "postpone":
      if (isActivity(act)) setTrack(plan.postpone(D(), n, act, t));
      return;
    case "move-back":
      if (isActivity(act)) setTrack(plan.moveBack(D(), n, act));
      return;
    case "open-session":
      if (isActivity(act)) openSession(n, act);
      return;
    case "sess-close":
      return closeSession();
    case "open-day":
      if (Number.isFinite(n)) openDay(n);
      return;
    case "day-close":
      return closeDay();
    case "sess-check":
      if (state.session) setTrack(plan.toggleCheck(D(), state.session.n, state.session.a));
      return;
    case "sess-kind": {
      const k = el.dataset.k;
      if (state.session && isActivity(k)) setTrack(plan.setClimb(D(), state.session.n, state.session.a, k));
      return;
    }
    case "guide-edit":
      state.editGuide = true;
      render();
      document.getElementById("guideEdit")?.focus();
      return;
    case "guide-cancel":
      state.editGuide = false;
      return render();
    case "guide-save": {
      const box = document.getElementById("guideEdit") as HTMLTextAreaElement | null;
      if (!box || !isActivity(act)) return;
      state.data.settings = plan.setGuide(D().settings, act, box.value);
      state.editGuide = false;
      void saveSettings();
      return render();
    }
    case "guide-reset":
      if (!isActivity(act)) return;
      return ask(`Replace your ${ACTS[act].label} with the suggested one?`, "Restore", () => {
        state.data.settings = plan.setGuide(D().settings, act, "");
        state.editGuide = false;
        void saveSettings();
        render();
      });
    case "sess-push": {
      const s = state.session;
      if (!s) return;
      flushNote();
      const to = plan.nextFreeN(D(), s.n, s.a, t);
      const track = plan.postpone(D(), s.n, s.a, t);
      state.session = { n: to, a: s.a };
      return setTrack(track);
    }
    case "sess-back": {
      const s = state.session;
      const ci = s && plan.carriedIn(D(), s.n, s.a);
      if (!s || !ci) return;
      flushNote();
      const track = plan.moveBack(D(), s.n, s.a);
      state.session = { n: ci.from, a: s.a };
      return setTrack(track);
    }
    case "finish-day": {
      const an = plan.activeN(D(), t);
      const left = plan.itemsFor(D(), an, t).filter((x) => !plan.isDoneN(D(), an, x, t));
      const finish = () => setTrack(plan.finishDay(D(), today()));
      if (left.length)
        ask(
          `Finish ${plan.dayLabel(D(), an)} with ${left.map((x) => ACTS[plan.climbFor(D(), an, x)].label).join(", ")} not done? To keep a session for later, use Push instead.`,
          `Finish ${plan.dayLabel(D(), an)}`,
          finish,
        );
      else finish();
      return;
    }
    case "undo-finish":
      return setTrack(plan.undoFinish(D(), t));
    case "seq-up":
    case "seq-down":
      return setSeq(plan.seqMove(plan.seq(D()), Number(el.dataset.i), a === "seq-up" ? -1 : 1));
    case "seq-toggle":
      if (isActivity(act)) setSeq(plan.seqToggle(plan.seq(D()), Number(el.dataset.i), act));
      return;
    case "seq-add":
      return setSeq(plan.seqAdd(plan.seq(D())));
    case "seq-remove": {
      const i = Number(el.dataset.i);
      if (plan.seqLen(D()) > 1) ask(`Remove Day ${i + 1} from the rotation?`, `Remove Day ${i + 1}`, () => setSeq(plan.seqRemove(plan.seq(D()), i)), true);
      return;
    }
    case "prog-edit":
      state.editProgram = true;
      return render();
    case "prog-cancel":
      state.editProgram = false;
      return render();
    case "prog-clear":
      return ask(
        "Remove the program dates? Your rotation stays, without blocks or rest weeks.",
        "Remove dates",
        () => {
          state.data.settings.program = clone(DEFAULT_SETTINGS.program);
          state.editProgram = false;
          void saveSettings();
          render();
        },
        true,
      );
    case "plan-reset":
      return ask("Replace your rotation with the suggested 7-day rotation?", "Restore", () => setSeq(clone(DEFAULT_SEQ)));
    case "start":
      return openTimer();
    case "t-close":
      if (T.reps.length && T.phase !== "done") ask("Close without saving these reps?", "Close", closeTimer, true);
      else closeTimer();
      return;
    case "t-start":
      return tStart();
    case "t-drop":
      return tDrop();
    case "t-skip":
      return tSkip();
    case "t-save":
      return tSave();
    case "t-discard":
      return ask("Discard this session?", "Discard", closeTimer, true);
    case "wt-up":
      return stepWeight(1);
    case "wt-down":
      return stepWeight(-1);
    case "form-open":
      state.showForm = true;
      state.editSession = null;
      return render();
    case "edit-session":
      state.editSession = el.dataset.id || null;
      state.showForm = false;
      render();
      document.getElementById("editForm")?.scrollIntoView({ block: "nearest" });
      return;
    case "edit-cancel":
      state.editSession = null;
      return render();
    case "form-cancel":
      state.showForm = false;
      return render();
    case "del": {
      const s = D().sessions.find((x) => x.id === el.dataset.id);
      if (s)
        ask(
          `Delete the ${gInfo(gOf(s)).name} ${s.hand} ${s.zone} session from ${fmtDate(s.date)}?`,
          "Delete",
          () => {
            state.data.sessions = D().sessions.filter((x) => x.id !== s.id);
            if (state.editSession === s.id) state.editSession = null;
            void saveSessions();
            render();
          },
          true,
        );
      return;
    }
    case "reset-settings":
      return ask("Restore the default zones and settings? Your rotation, program and Strength A and B stay as they are.", "Restore", () => {
        const { seq, program, guides } = state.data.settings;
        state.data.settings = { ...clone(DEFAULT_SETTINGS), seq, program };
        if (guides) state.data.settings.guides = guides;
        void saveSettings();
        render();
      });
    case "reload-app":
      return applyUpdate();
    case "export":
      return doExport();
    case "import":
      return (document.getElementById("importFile") as HTMLInputElement).click();
  }
});

document.addEventListener("input", (e) => {
  const el = e.target as HTMLTextAreaElement;
  if (el.id !== "sessNote") return;
  const a = el.dataset.a;
  if (!isActivity(a)) return;
  pendingNote = { n: Number(el.dataset.n), a, text: el.value };
  setNoteStatus("Saving…");
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(flushNote, 600);
});
document.addEventListener("focusout", (e) => {
  if ((e.target as HTMLElement).id === "sessNote") flushNote();
});

document.addEventListener("change", (e) => {
  const inp = e.target as HTMLInputElement;
  if (inp.id === "importFile" && inp.files && inp.files[0]) {
    void doImport(inp.files[0]);
    inp.value = "";
  }
});

document.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const fd = new FormData(form);
  const num = (k: string) => Number(String(fd.get(k) ?? "").replace(",", "."));
  if (form.id === "addForm" || form.id === "editForm") {
    const f = readSessionFields((k) => fd.get(k) as string, today());
    if (typeof f === "string") return notify(f);
    if (form.id === "editForm") {
      state.data.sessions = updateSession(D().sessions, form.dataset.id || "", f);
      state.editSession = null;
    } else {
      state.data.sessions = D().sessions.concat([{ id: uid(), created: Date.now(), ...f }]);
      state.showForm = false;
    }
    void saveSessions();
    render();
  } else if (form.id === "progForm") {
    const start = String(fd.get("start") || ""), end = String(fd.get("end") || "");
    if (!start) return;
    if (end && end < start) return notify("The end date must be after the start date.");
    state.data.settings.program = {
      start,
      end,
      block: Math.max(1, Math.round(num("block")) || 4),
      rest: Math.max(0, Math.round(num("rest")) || 0),
    };
    state.editProgram = false;
    void saveSettings();
    render();
  } else if (form.id === "setForm") {
    const pos = (k: string, d: number) => {
      const v = num(k);
      return v > 0 ? v : d;
    };
    const s = state.data.settings;
    s.zones = s.zones.map((z, i) => ({
      name: z.name,
      bottom: pos("b" + i, z.bottom),
      top: pos("t" + i, z.top),
      target: pos("g" + i, z.target),
      reps: Math.round(pos("r" + i, z.reps)),
    }));
    s.rest = pos("rest", s.rest);
    s.oneRMTime = pos("onerm", s.oneRMTime);
    s.steps = { prometheus: pos("step-prometheus", s.steps.prometheus || 1), sisyphus: pos("step-sisyphus", s.steps.sisyphus || 1) };
    s.starter = {
      prometheus: s.zones.map((_, i) => Math.max(0, num("st-prometheus-" + i) || 0)),
      sisyphus: s.zones.map((_, i) => Math.max(0, num("st-sisyphus-" + i) || 0)),
    };
    s.starterCount = Math.max(0, Math.round(num("startercount")) || 0);
    void saveSettings();
    render();
    notify("Settings saved.");
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && askOpen()) closeAsk(false);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushNote();
  if (document.visibilityState === "visible") {
    onVisible();
    // A new calendar day may have started while the app was in the background.
    if (!T.open && !askOpen() && renderedDay !== today()) render();
  }
});

/* ---------- Start ---------- */
render();
void load().then(() => {
  render();
  void requestPersist().then(() => {
    if (state.view === "settings") render();
  });
});

/* ---------- Updates ---------- */
/*
 * The app opens from its offline cache, so a new deploy is downloaded in the background by a new
 * service worker. When that worker takes over, reload straight away if nothing is in progress;
 * otherwise show an "Update now" banner. Without this the new version only appeared on the launch
 * after next, which on Android can take a long time because the app often isn't fully closed.
 */
function busy(): boolean {
  const a = document.activeElement;
  const typing = !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT");
  return T.open || askOpen() || !!pendingNote || typing || state.showForm || !!state.editSession || state.editProgram || state.editGuide;
}
function applyUpdate() {
  flushNote();
  location.reload();
}
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  // Only an update replaces an existing controller; the very first install must not trigger a reload.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    if (!busy()) {
      reloading = true;
      applyUpdate();
    } else if (!state.updateReady) {
      // Insert the banner without re-rendering, so typing (and the phone keyboard) isn't interrupted.
      state.updateReady = true;
      app.insertAdjacentHTML("afterbegin", UPDATE_BANNER);
    }
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register(import.meta.env.BASE_URL + "sw.js", { scope: import.meta.env.BASE_URL })
      .then((reg) => {
        // Look for a new version whenever the app comes back to the foreground.
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") void reg.update().catch(() => {});
        });
      })
      .catch(() => {});
  });
}
