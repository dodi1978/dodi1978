// The Questionnaires tab: saved questionnaires, each with a title and an ordered list of
// questions. Questions are single items from the standard questionnaires (the item bank:
// BUS-11, SUS, UMUX-LITE) or your own (rating scale, multiple choice, yes/no, open).

import { h, api, toast, fail, fill, busy, confirmDialog, plural, when, exportMenu } from "./ui.js";

const SCALE_PRESETS = [
  ["1-5-agree", "1–5, strongly disagree … strongly agree", { min: 1, max: 5, low: "Strongly disagree", high: "Strongly agree" }],
  ["1-7-agree", "1–7, strongly disagree … strongly agree", { min: 1, max: 7, low: "Strongly disagree", high: "Strongly agree" }],
  ["1-5-sat", "1–5, very dissatisfied … very satisfied", { min: 1, max: 5, low: "Very dissatisfied", high: "Very satisfied" }],
  ["0-10", "0–10, not at all … extremely", { min: 0, max: 10, low: "Not at all", high: "Extremely" }],
];
const NEW_QUESTION = {
  rating: () => ({ kind: "own", type: "rating", text: "", min: 1, max: 5, low: "Strongly disagree", high: "Strongly agree" }),
  choice: () => ({ kind: "own", type: "choice", text: "", options: ["", ""] }),
  multi: () => ({ kind: "own", type: "multi", text: "", options: ["", ""] }),
  yes_no: () => ({ kind: "own", type: "yes_no", text: "" }),
  text: () => ({ kind: "own", type: "text", text: "" }),
};
const short = (def) => def.name.split(" (")[0];

// What standard scores the chosen items allow (mirrors the server's scoring plan).
export function scoringSummary(questions, instruments) {
  const out = [];
  for (const [k, def] of Object.entries(instruments)) {
    const n = questions.filter((q) => q.kind === "item" && q.source === k).length;
    if (!n) continue;
    const all = def.items.length;
    if (n === all) out.push({ ok: true, text: `${short(def)}: all ${all} items, so the ${short(def)} score (0–100) is calculated.` });
    else if (k === "bus11") out.push({ ok: true, text: `${short(def)}: ${n} of ${all} items, so an adapted ${short(def)} score is calculated from them (and the factor means of the factors included).` });
    else out.push({ ok: false, text: `${short(def)}: ${n} of ${all} items. The ${short(def)} score needs all ${all}, so none is calculated; each item's mean is still shown.` });
  }
  return out;
}

export async function questionnairesTab(body, projectId, _overview, extra = []) {
  if (extra[0]) return editorPage(body, projectId, extra[0]);
  return listPage(body, projectId);
}

// ---------- the list ----------

async function listPage(body, projectId) {
  const [{ questionnaires, instruments }, { share }] = await Promise.all([
    api("GET", `/api/projects/${projectId}/questionnaires`),
    api("GET", `/api/projects/${projectId}/share`),
  ]);
  const reload = () => listPage(body, projectId).catch(fail);
  const setChatQuestionnaire = async (id) => {
    try {
      await api("PUT", `/api/projects/${projectId}/share`, { share: { questionnaireId: id } });
      toast(id ? "Real users will see this questionnaire after the chat." : "No questionnaire after the real-user chat.");
      reload();
    } catch (err) {
      fail(err);
    }
  };

  const cards = questionnaires.map((q) => {
    const counts = {};
    for (const x of q.questions) {
      const key = x.kind === "item" ? short(instruments[x.source]) : "own";
      counts[key] = (counts[key] ?? 0) + 1;
    }
    const parts = Object.entries(counts).map(([k, n]) => (k === "own" ? `${plural(n, "question")} of your own` : `${n} ${k} item${n === 1 ? "" : "s"}`));
    return h("div", { class: "card set-card qn-card" },
      h("div", { class: "row" },
        h("a", { class: "set-title", href: `#/p/${projectId}/setup/questionnaires/${q.id}` }, q.title),
        h("span", { class: "spacer" }),
        q.forRealUsers ? h("span", { class: "badge ok", title: "Shown after the real-user chat (shared link)" }, "after the real-user chat") : null),
      h("p", { class: "small muted" }, q.questions.length ? `${plural(q.questions.length, "question")}: ${parts.join(", ")}` : "No questions yet"),
      scoringSummary(q.questions, instruments).length ? h("ul", { class: "small qn-plan" }, scoringSummary(q.questions, instruments).map((s) => h("li", { class: s.ok ? "" : "muted" }, s.text))) : null,
      h("p", { class: "small" },
        q.answered ? h("a", { href: `#/p/${projectId}/interactions?questionnaireId=${q.id}` }, `Answered in ${plural(q.answered, "conversation")}`) : h("span", { class: "muted" }, "Not answered yet"),
        q.answered ? [" · ", h("a", { href: `#/p/${projectId}/results/measures?questionnaire=${q.id}` }, "Results")] : null,
        h("span", { class: "muted" }, ` · changed ${when(q.updatedAt)}`)),
      h("div", { class: "row" },
        h("a", { class: "button", href: `#/p/${projectId}/setup/questionnaires/${q.id}` }, "Edit"),
        q.forRealUsers
          ? h("button", { onclick: () => setChatQuestionnaire(null) }, "Stop using after the chat")
          : h("button", { disabled: !q.questions.length, title: q.questions.length ? "" : "Add questions first", onclick: () => setChatQuestionnaire(q.id) }, "Use after the real-user chat"),
        h("span", { class: "spacer" }),
        exportMenu([
          ["Questions (Excel)", `/api/questionnaires/${q.id}/export`],
          ["Questions (CSV)", `/api/questionnaires/${q.id}/export?format=csv`],
          q.answered ? ["Answers (Excel)", `/api/questionnaires/${q.id}/export?part=answers`, `${plural(q.answered, "conversation")}`] : null,
          q.answered ? ["Answers (CSV)", `/api/questionnaires/${q.id}/export?part=answers&format=csv`] : null,
        ]),
        h("button", { class: "link-button", onclick: async () => {
          try {
            const r = await api("POST", `/api/questionnaires/${q.id}/duplicate`);
            location.hash = `#/p/${projectId}/setup/questionnaires/${r.questionnaire.id}`;
          } catch (err) {
            fail(err);
          }
        } }, "Duplicate"),
        h("button", { class: "link-button danger", onclick: async () => {
          if (!(await confirmDialog(`Delete “${q.title}”?${q.forRealUsers ? " Real users will no longer be asked to fill it in." : ""}${q.answered ? " The answers already given are kept, and still shown under Results." : ""}`))) return;
          try {
            await api("DELETE", `/api/questionnaires/${q.id}`);
            reload();
          } catch (err) {
            fail(err);
          }
        } }, "Delete")));
  });

  const title = h("input", { id: "qn-new-title", maxlength: 120, placeholder: "e.g. Pilot study: usability and rapport", required: true });
  const start = h("select", { id: "qn-new-from" },
    h("option", { value: "" }, "Empty: I'll choose the questions"),
    Object.entries(instruments).map(([k, def]) => h("option", { value: k }, `All of ${short(def)} (${def.items.length} items)`)),
    h("option", { value: "sus,umux_lite" }, "All of SUS and UMUX-LITE"),
    h("option", { value: "bus11,sus,umux_lite" }, "All three standard questionnaires"));
  const create = h("button", { class: "primary", type: "submit" }, "Create questionnaire");
  const form = h("form", { class: "card", onsubmit: async (e) => {
    e.preventDefault();
    const done = busy(create, "Creating…");
    try {
      const r = await api("POST", `/api/projects/${projectId}/questionnaires`, { title: title.value, from: start.value ? start.value.split(",") : [] });
      location.hash = `#/p/${projectId}/setup/questionnaires/${r.questionnaire.id}`;
    } catch (err) {
      fail(err);
      done();
    }
  } },
    h("h2", { style: "margin-top:0" }, "New questionnaire"),
    h("div", { class: "grid-2" },
      h("div", { class: "field" }, h("label", { for: "qn-new-title" }, "Title"), title),
      h("div", { class: "field" }, h("label", { for: "qn-new-from" }, "Start with"), start)),
    create);

  const linked = questionnaires.find((q) => q.id === share?.questionnaireId);
  fill(body,
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Questionnaires"),
      h("p", { class: "muted" }, "Questionnaires people fill in after a chat. Put together your own from single items of BUS-11, SUS and UMUX-LITE and your own questions (rating scales, multiple choice, yes/no, open questions), and save each under a title. Then choose which one real users see after the shared chat, and which one simulated users fill in for a simulation."),
      h("p", { class: "small" }, h("strong", {}, "After the real-user chat: "), linked ? linked.title : "none", " · ", h("a", { href: `#/p/${projectId}/setup/chat` }, "Participant chat settings"))),
    questionnaires.length ? h("div", { class: "set-list" }, cards) : h("p", { class: "muted" }, "No questionnaires yet."),
    form);
}

// ---------- the editor ----------

async function editorPage(body, projectId, qid) {
  const data = await api("GET", `/api/questionnaires/${qid}`);
  const { instruments, ownTypes } = data;
  const q = data.questionnaire;
  let questions = q.questions.map((x) => ({ ...x, options: x.options ? [...x.options] : undefined }));
  let dirty = false;
  const changed = () => {
    dirty = true;
    saveState.textContent = "Unsaved changes";
  };
  const reload = () => editorPage(body, projectId, qid).catch(fail);

  const title = h("input", { id: "qe-title", value: q.title, maxlength: 120, oninput: changed });
  const intro = h("textarea", { id: "qe-intro", rows: 2, maxlength: 1000, oninput: changed }, q.intro);
  const list = h("div", { class: "qe-list" });
  const bank = h("div", { class: "qe-bank" });
  const plan = h("div", { class: "qe-plan" });
  const saveState = h("span", { class: "small muted" });

  const has = (source, index) => questions.some((x) => x.kind === "item" && x.source === source && x.index === index);

  const drawPlan = () => {
    const s = scoringSummary(questions, instruments);
    fill(plan, s.length ? h("ul", { class: "small qn-plan" }, s.map((x) => h("li", { class: x.ok ? "" : "muted" }, x.text))) : h("p", { class: "small muted" }, "No standard items yet: no standard scores. Your own questions are summarised under Results."));
  };

  const drawBank = () => fill(bank, Object.entries(instruments).map(([k, def]) => {
    const added = def.items.filter((_, i) => has(k, i)).length;
    return h("details", { class: "qe-instrument", open: added && added < def.items.length ? true : undefined },
      h("summary", {}, h("strong", {}, short(def)), h("span", { class: "small muted" }, ` · ${added} of ${def.items.length} added · 1–${def.points}`)),
      h("p", { class: "small muted" }, def.source),
      def.checkWording ? h("p", { class: "notice small" }, "Please check this wording against your copy of the published scale: it could not be checked against the original paper here. You can reword any item once added.") : null,
      h("div", { class: "row" },
        h("button", { type: "button", class: "small", disabled: added === def.items.length, onclick: () => {
          def.items.forEach((t, i) => { if (!has(k, i)) questions.push({ kind: "item", source: k, index: i, text: t, id: `${k}_${i + 1}` }); });
          changed();
          redraw();
        } }, added ? "Add the rest" : `Add all ${def.items.length} items`)),
      h("ol", { class: "qe-items" }, def.items.map((t, i) => h("li", {},
        h("span", { class: "small" }, t),
        has(k, i)
          ? h("span", { class: "small muted" }, "added")
          : h("button", { type: "button", class: "link-button small", "aria-label": `Add ${short(def)} item ${i + 1}`, onclick: () => {
            questions.push({ kind: "item", source: k, index: i, text: t, id: `${k}_${i + 1}` });
            changed();
            redraw();
            list.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          } }, "+ Add")))));
  }));

  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= questions.length) return;
    [questions[i], questions[j]] = [questions[j], questions[i]];
    changed();
    drawList();
  };
  const remove = (i) => {
    questions.splice(i, 1);
    changed();
    redraw();
  };

  const settingsFor = (x) => {
    if (x.kind === "item") {
      const def = instruments[x.source];
      return h("div", { class: "small muted" }, `Answered 1–${def.points}: ${def.anchors[0].toLowerCase()} … ${def.anchors[1].toLowerCase()}. `,
        x.text !== def.items[x.index] ? h("button", { type: "button", class: "link-button small", onclick: () => { x.text = def.items[x.index]; changed(); drawList(); } }, "Back to the published wording") : null);
    }
    if (x.type === "rating") {
      const min = h("select", { "aria-label": "From", onchange: (e) => { x.min = Number(e.target.value); changed(); } }, [0, 1].map((n) => h("option", { value: n, selected: n === x.min }, String(n))));
      const max = h("select", { "aria-label": "To", onchange: (e) => { x.max = Number(e.target.value); changed(); } }, [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => h("option", { value: n, selected: n === x.max }, String(n))));
      const preset = h("select", { "aria-label": "Common scales", onchange: (e) => {
        const p = SCALE_PRESETS.find(([k]) => k === e.target.value)?.[2];
        if (!p) return;
        Object.assign(x, p);
        changed();
        drawList();
      } }, h("option", { value: "" }, "Use a common scale…"), SCALE_PRESETS.map(([k, l]) => h("option", { value: k }, l)));
      return h("div", {},
        h("div", { class: "qo-scale" }, h("label", { class: "small" }, "From ", min), h("label", { class: "small" }, "to ", max), preset),
        h("div", { class: "grid-2" },
          h("label", { class: "small" }, "Label for the lowest point", h("input", { value: x.low ?? "", maxlength: 60, placeholder: "e.g. Strongly disagree", oninput: (e) => { x.low = e.target.value; changed(); } })),
          h("label", { class: "small" }, "Label for the highest point", h("input", { value: x.high ?? "", maxlength: 60, placeholder: "e.g. Strongly agree", oninput: (e) => { x.high = e.target.value; changed(); } }))));
    }
    if (x.type === "choice" || x.type === "multi") {
      const box = h("div", { class: "qo-options" });
      const draw = () => fill(box, x.options.map((opt, i) => h("div", { class: "qo-option" },
        h("input", { value: opt, maxlength: 120, placeholder: `Option ${i + 1}`, "aria-label": `Option ${i + 1}`, oninput: (e) => { x.options[i] = e.target.value; changed(); } }),
        h("button", { type: "button", class: "link-button danger small", disabled: x.options.length <= 2, "aria-label": `Delete option ${i + 1}`, onclick: () => { x.options.splice(i, 1); changed(); draw(); } }, "×"))));
      draw();
      return h("div", {},
        h("div", { class: "small muted" }, x.type === "multi" ? "People can tick several options." : "People choose one option."),
        box,
        h("button", { type: "button", class: "link-button small", onclick: () => {
          if (x.options.length >= 15) return toast("At most 15 options.", "error");
          x.options.push("");
          changed();
          draw();
          box.lastElementChild?.querySelector("input")?.focus();
        } }, "+ Option"));
    }
    return h("div", { class: "small muted" }, x.type === "text" ? "People type their answer in their own words." : "People answer Yes or No.");
  };

  const drawList = () => {
    if (!questions.length) {
      fill(list, h("p", { class: "muted" }, "No questions yet. Add items from the standard questionnaires, or your own questions."));
      return;
    }
    fill(list, questions.map((x, i) => {
      const label = x.kind === "item" ? `${short(instruments[x.source])} item ${x.index + 1}` : ownTypes[x.type];
      const textInput = h("input", { class: "qo-text", value: x.text, maxlength: x.kind === "item" ? 400 : 500, "aria-label": `Question ${i + 1}`, placeholder: "Your question", oninput: (e) => { x.text = e.target.value; changed(); } });
      const typeSel = x.kind === "own" ? h("select", { "aria-label": "Type of question", onchange: (e) => {
        const fresh = NEW_QUESTION[e.target.value]();
        Object.assign(x, { ...fresh, text: x.text, id: x.id });
        if (!x.options) delete x.options;
        changed();
        drawList();
      } }, Object.entries(ownTypes).map(([k, l]) => h("option", { value: k, selected: k === x.type }, l))) : null;
      return h("div", { class: `qo-card${x.kind === "item" ? " is-item" : ""}` },
        h("div", { class: "row qo-head" },
          h("strong", {}, `${i + 1}.`), h("span", { class: `badge ${x.kind === "item" ? "unit-user" : ""}` }, label),
          h("span", { class: "spacer" }),
          h("button", { type: "button", class: "link-button", disabled: i === 0, "aria-label": "Move up", onclick: () => move(i, -1) }, "↑"),
          h("button", { type: "button", class: "link-button", disabled: i === questions.length - 1, "aria-label": "Move down", onclick: () => move(i, 1) }, "↓"),
          h("button", { type: "button", class: "link-button danger", onclick: () => remove(i) }, "Delete")),
        h("div", { class: typeSel ? "qo-main" : "" }, textInput, typeSel),
        h("div", { class: "qo-settings" }, settingsFor(x)));
    }));
  };
  const redraw = () => {
    drawList();
    drawBank();
    drawPlan();
  };
  redraw();

  const save = h("button", { class: "primary", onclick: async () => {
    const incomplete = questions.filter((x) => x.kind === "own" && (!x.text.trim() || (x.options && x.options.filter((o) => o.trim()).length < 2)));
    if (incomplete.length && !(await confirmDialog(`${incomplete.length === 1 ? "One question has" : `${incomplete.length} questions have`} no text, or fewer than two options, and will be left out. Save anyway?`, "Save"))) return;
    const done = busy(save, "Saving…");
    try {
      await api("PUT", `/api/questionnaires/${qid}`, { title: title.value, intro: intro.value, questions });
      dirty = false;
      toast("Questionnaire saved.");
      reload();
    } catch (err) {
      fail(err);
      done();
    }
  } }, "Save questionnaire");
  const onLeave = (e) => {
    if (!dirty || !body.isConnected) return;
    e.preventDefault();
    e.returnValue = "";
  };
  window.addEventListener("beforeunload", onLeave);
  window.addEventListener("hashchange", () => window.removeEventListener("beforeunload", onLeave), { once: true });

  const addOwn = h("div", { class: "row qo-add" },
    [["rating", "+ Rating scale"], ["choice", "+ Multiple choice (one answer)"], ["multi", "+ Multiple choice (several answers)"], ["yes_no", "+ Yes / no"], ["text", "+ Open question"]].map(([k, l]) =>
      h("button", { type: "button", class: "small", onclick: () => {
        questions.push(NEW_QUESTION[k]());
        changed();
        drawList();
        drawPlan();
        list.lastElementChild?.querySelector(".qo-text")?.focus();
      } }, l)));

  fill(body,
    h("div", { class: "row" }, h("a", { href: `#/p/${projectId}/setup/questionnaires` }, "← All questionnaires"), h("span", { class: "spacer" }),
      exportMenu([
        ["Questions (Excel)", `/api/questionnaires/${qid}/export`, "As last saved"],
        ["Questions (CSV)", `/api/questionnaires/${qid}/export?format=csv`],
        q.answered ? ["Answers (Excel)", `/api/questionnaires/${qid}/export?part=answers`] : null,
        q.answered ? ["Answers (CSV)", `/api/questionnaires/${qid}/export?part=answers&format=csv`] : null,
      ])),
    h("div", { class: "card" },
      h("div", { class: "grid-2" },
        h("div", { class: "field" }, h("label", { for: "qe-title" }, "Title"), title),
        h("div", { class: "field" }, h("label", {}, "Used"),
          h("div", { class: "small", style: "padding-top:0.4rem" },
            q.forRealUsers ? "After the real-user chat (shared link). " : "Not after the real-user chat. ",
            h("a", { href: `#/p/${projectId}/setup/questionnaires` }, "Change"), " · ",
            q.answered ? h("a", { href: `#/p/${projectId}/interactions?questionnaireId=${q.id}` }, `answered in ${plural(q.answered, "conversation")}`) : "not answered yet",
            q.answered ? [" · ", h("a", { href: `#/p/${projectId}/results/measures?questionnaire=${q.id}` }, "Results")] : null))),
      h("div", { class: "field" }, h("label", { for: "qe-intro" }, "Introduction shown above the questions"), intro),
      q.answered ? h("p", { class: "small muted" }, "Changes apply to new answers; answers already given keep the questions as they were asked.") : null),
    h("div", { class: "qe-layout" },
      h("div", { class: "card qe-questions" },
        h("h2", { style: "margin-top:0" }, "Questions, in the order shown"),
        list,
        h("h3", {}, "Add your own question"),
        addOwn,
        h("h3", {}, "Standard scores"),
        plan),
      h("div", { class: "card qe-side" },
        h("h2", { style: "margin-top:0" }, "Item bank"),
        h("p", { class: "small muted" }, "Add single items from the standard questionnaires, or all of them. Each item can be added once; reword it in the list once added."),
        bank)),
    h("div", { class: "row qn-save" }, save, saveState));
}
