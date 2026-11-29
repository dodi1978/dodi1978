// Chat → Questionnaire: the questions real users (and, if chosen, simulated users) answer
// after the chat. Standard questionnaires (items can be reworded or left out) and your own
// questions (rating scales, multiple choice, yes/no, open questions).

import { h, api, toast, fail, fill, busy, confirmDialog } from "./ui.js";

const NEW_QUESTION = {
  rating: { type: "rating", min: 1, max: 5, low: "Strongly disagree", high: "Strongly agree" },
  choice: { type: "choice", options: ["", ""] },
  multi: { type: "multi", options: ["", ""] },
  yes_no: { type: "yes_no" },
  text: { type: "text" },
};
const SCALE_PRESETS = [
  ["1-5-agree", "1–5, strongly disagree … strongly agree", { min: 1, max: 5, low: "Strongly disagree", high: "Strongly agree" }],
  ["1-7-agree", "1–7, strongly disagree … strongly agree", { min: 1, max: 7, low: "Strongly disagree", high: "Strongly agree" }],
  ["1-5-sat", "1–5, very dissatisfied … very satisfied", { min: 1, max: 5, low: "Very dissatisfied", high: "Very satisfied" }],
  ["0-10", "0–10, not at all … extremely", { min: 0, max: 10, low: "Not at all", high: "Extremely" }],
];

export async function questionnaireTab(body, projectId) {
  const data = await api("GET", `/api/projects/${projectId}/questionnaire`);
  const { instruments, ownTypes } = data;
  const q = data.questionnaire;
  const reload = () => questionnaireTab(body, projectId).catch(fail);
  let dirty = false;
  const changed = () => { dirty = true; };

  const realUsers = h("input", { type: "checkbox", id: "qn-real", checked: q.realUsers, onchange: changed, style: "width:auto" });
  const intro = h("textarea", { id: "qn-intro", rows: 2, maxlength: 1000, oninput: changed }, q.intro);

  // ---- Standard questionnaires: tick to use; reword or leave out items.
  const instrumentCards = Object.entries(instruments).map(([key, def]) => {
    const on = h("input", { type: "checkbox", class: "qn-use", value: key, checked: q.instruments.includes(key), style: "width:auto", onchange: changed });
    const current = q.wording?.[key] ?? def.items;
    const removed = new Set(q.removed?.[key] ?? []);
    const scoringNote = h("p", { class: "small qn-scoring-note" });
    const noteFor = () => {
      const gone = [...removed].sort((a, b) => a - b).map((i) => i + 1);
      if (!gone.length) scoringNote.textContent = "";
      else if (key === "bus11") scoringNote.textContent = `Item${gone.length > 1 ? "s" : ""} ${gone.join(", ")} left out: the score (and the factor means) will use the remaining items and be marked “adapted”.`;
      else scoringNote.textContent = `Item${gone.length > 1 ? "s" : ""} ${gone.join(", ")} left out: the standard ${def.name.split(" (")[0]} score needs every item, so no score will be calculated. Answers to the other items are still saved.`;
    };
    const rows = current.map((t, i) => {
      const input = h("input", { id: `qn-${key}-${i}`, class: `qn-w-${key}`, value: t, maxlength: 400, oninput: changed });
      const row = h("div", { class: `qn-item${removed.has(i) ? " is-removed" : ""}` });
      const toggle = h("button", { type: "button", class: "link-button small", onclick: () => {
        if (removed.has(i)) removed.delete(i);
        else {
          if (removed.size >= def.items.length - 1) return toast("Keep at least one item, or untick the questionnaire.", "error");
          removed.add(i);
        }
        row.classList.toggle("is-removed", removed.has(i));
        toggle.textContent = removed.has(i) ? "Restore" : "Delete";
        input.disabled = removed.has(i);
        noteFor();
        changed();
      } }, removed.has(i) ? "Restore" : "Delete");
      input.disabled = removed.has(i);
      fill(row,
        h("label", { for: `qn-${key}-${i}`, class: "small muted" }, `Item ${i + 1}${def.factors ? ` · ${def.factors.find((f) => f.items.includes(i))?.name ?? ""}` : ""}`),
        h("div", { class: "qn-item-row" }, input, toggle));
      return row;
    });
    noteFor();
    const card = h("div", { class: "card qn-instrument", "data-key": key },
      h("label", { class: "check qn-title" }, on, h("strong", {}, def.name), h("span", { class: "small muted" }, ` · ${def.items.length} items, 1–${def.points}`)),
      h("p", { class: "small muted" }, def.source),
      h("p", { class: "small" }, h("strong", {}, "Scoring: "), def.scoring),
      def.checkWording ? h("p", { class: "notice small" }, "Please check this wording against your copy of the published scale before you use it: it could not be checked against the original paper here. You can correct any item below.") : null,
      scoringNote,
      h("details", { open: q.wording?.[key] || removed.size ? true : undefined },
        h("summary", {}, "Items: reword or delete"),
        h("p", { class: "hint" }, "Keep the order and meaning of the items you use: the scoring depends on them. Deleted items are not shown to anyone; you can restore them."),
        rows,
        h("button", { type: "button", class: "link-button small", onclick: () => {
          def.items.forEach((t, i) => { document.getElementById(`qn-${key}-${i}`).value = t; });
          changed();
        } }, "Reset to the published wording")));
    card.removedItems = () => [...removed];
    return card;
  });

  // ---- Your own questions: add, delete, reorder; settings per type.
  const ownList = h("div", { class: "qn-own" });
  const renumber = () => {
    const rows = [...ownList.querySelectorAll(".qo-card")];
    rows.forEach((r, i) => {
      r.querySelector(".qo-num").textContent = `Question ${i + 1}`;
      r.querySelector(".qo-up").disabled = i === 0;
      r.querySelector(".qo-down").disabled = i === rows.length - 1;
    });
    emptyOwn.hidden = rows.length > 0;
  };
  const emptyOwn = h("p", { class: "muted small" }, "No questions of your own yet. Add one with the buttons below.");
  const ownCard = (o) => {
    const textInput = h("input", { class: "qo-text", value: o.text ?? "", maxlength: 500, "aria-label": "Question", placeholder: "Your question", oninput: changed });
    const type = h("select", { class: "qo-type", "aria-label": "Type of question", onchange: () => { changed(); drawSettings(); } },
      Object.entries(ownTypes).map(([k, l]) => h("option", { value: k, selected: k === o.type }, l)));
    const settings = h("div", { class: "qo-settings" });
    const state = { min: o.min ?? 1, max: o.max ?? 5, low: o.low ?? "", high: o.high ?? "", options: o.options ?? ["", ""] };
    const drawSettings = () => {
      if (type.value === "rating") {
        const min = h("select", { class: "qo-min", "aria-label": "From", onchange: (e) => { state.min = Number(e.target.value); changed(); } }, [0, 1].map((n) => h("option", { value: n, selected: n === state.min }, String(n))));
        const max = h("select", { class: "qo-max", "aria-label": "To", onchange: (e) => { state.max = Number(e.target.value); changed(); } }, [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => h("option", { value: n, selected: n === state.max }, String(n))));
        const low = h("input", { class: "qo-low", value: state.low, maxlength: 60, placeholder: "e.g. Strongly disagree", oninput: (e) => { state.low = e.target.value; changed(); } });
        const high = h("input", { class: "qo-high", value: state.high, maxlength: 60, placeholder: "e.g. Strongly agree", oninput: (e) => { state.high = e.target.value; changed(); } });
        const preset = h("select", { "aria-label": "Common scales", onchange: (e) => {
          const p = SCALE_PRESETS.find(([k]) => k === e.target.value)?.[2];
          if (!p) return;
          Object.assign(state, p);
          changed();
          drawSettings();
        } }, h("option", { value: "" }, "Use a common scale…"), SCALE_PRESETS.map(([k, l]) => h("option", { value: k }, l)));
        fill(settings,
          h("div", { class: "qo-scale" },
            h("label", { class: "small" }, "From ", min), h("label", { class: "small" }, "to ", max), preset),
          h("div", { class: "grid-2" },
            h("label", { class: "small" }, `Label for the lowest point`, low),
            h("label", { class: "small" }, `Label for the highest point`, high)));
      } else if (type.value === "choice" || type.value === "multi") {
        const list = h("div", { class: "qo-options" });
        const drawOptions = () => fill(list, state.options.map((opt, i) => h("div", { class: "qo-option" },
          h("input", { value: opt, maxlength: 120, placeholder: `Option ${i + 1}`, "aria-label": `Option ${i + 1}`, oninput: (e) => { state.options[i] = e.target.value; changed(); } }),
          h("button", { type: "button", class: "link-button danger small", disabled: state.options.length <= 2, "aria-label": `Delete option ${i + 1}`, onclick: () => { state.options.splice(i, 1); changed(); drawOptions(); } }, "×"))));
        drawOptions();
        fill(settings,
          h("div", { class: "small muted" }, type.value === "multi" ? "People can tick several options." : "People choose one option."),
          list,
          h("button", { type: "button", class: "link-button small", onclick: () => {
            if (state.options.length >= 15) return toast("At most 15 options.", "error");
            state.options.push("");
            changed();
            drawOptions();
            list.lastElementChild?.querySelector("input")?.focus();
          } }, "+ Option"));
      } else if (type.value === "text") {
        fill(settings, h("div", { class: "small muted" }, "People type their answer in their own words."));
      } else fill(settings, h("div", { class: "small muted" }, "People answer Yes or No."));
    };
    drawSettings();
    const card = h("div", { class: "qo-card", "data-id": o.id ?? "" },
      h("div", { class: "row qo-head" },
        h("strong", { class: "qo-num" }), h("span", { class: "spacer" }),
        h("button", { type: "button", class: "link-button qo-up", "aria-label": "Move up", onclick: () => { card.previousElementSibling?.before(card); renumber(); changed(); } }, "↑"),
        h("button", { type: "button", class: "link-button qo-down", "aria-label": "Move down", onclick: () => { card.nextElementSibling?.after(card); renumber(); changed(); } }, "↓"),
        h("button", { type: "button", class: "link-button danger", onclick: () => { card.remove(); renumber(); changed(); } }, "Delete")),
      h("div", { class: "qo-main" }, textInput, type),
      settings);
    card.collect = () => ({
      id: card.dataset.id || undefined,
      text: textInput.value,
      type: type.value,
      ...(type.value === "rating" ? { min: state.min, max: state.max, low: state.low, high: state.high } : {}),
      ...(type.value === "choice" || type.value === "multi" ? { options: state.options.map((x) => x.trim()).filter(Boolean) } : {}),
    });
    return card;
  };
  for (const o of q.own) ownList.append(ownCard(o));
  const addButtons = h("div", { class: "row qo-add" },
    h("span", { class: "small muted" }, "Add:"),
    [["rating", "+ Rating scale"], ["choice", "+ Multiple choice (one answer)"], ["multi", "+ Multiple choice (several answers)"], ["yes_no", "+ Yes / no"], ["text", "+ Open question"]].map(([k, l]) =>
      h("button", { type: "button", onclick: () => {
        const card = ownCard({ ...NEW_QUESTION[k], options: NEW_QUESTION[k].options ? [...NEW_QUESTION[k].options] : undefined });
        ownList.append(card);
        renumber();
        changed();
        card.querySelector(".qo-text").focus();
      } }, l)));
  renumber();

  const collect = () => ({
    realUsers: realUsers.checked,
    intro: intro.value,
    instruments: [...body.querySelectorAll(".qn-use:checked")].map((c) => c.value),
    wording: Object.fromEntries(Object.keys(instruments).map((k) => [k, [...body.querySelectorAll(`.qn-w-${k}`)].map((i) => i.value)])),
    removed: Object.fromEntries(instrumentCards.map((c) => [c.dataset.key, c.removedItems()])),
    own: [...ownList.querySelectorAll(".qo-card")].map((c) => c.collect()),
  });
  const save = h("button", { class: "primary", onclick: async () => {
    const wanted = collect();
    const incomplete = wanted.own.filter((o) => !o.text.trim() || (o.options && o.options.length < 2));
    if (incomplete.length && !(await confirmDialog(`${incomplete.length === 1 ? "One question has" : `${incomplete.length} questions have`} no text, or fewer than two options, and will be left out. Save anyway?`, "Save"))) return;
    const done = busy(save, "Saving…");
    try {
      await api("PUT", `/api/projects/${projectId}/questionnaire`, { questionnaire: wanted });
      dirty = false;
      toast("Questionnaire saved.");
      reload();
    } catch (err) {
      fail(err);
      done();
    }
  } }, "Save questionnaire");
  // Leaving with unsaved changes asks first.
  const onLeave = (e) => {
    if (!dirty || !body.isConnected) return;
    e.preventDefault();
    e.returnValue = "";
  };
  window.addEventListener("beforeunload", onLeave);
  window.addEventListener("hashchange", () => window.removeEventListener("beforeunload", onLeave), { once: true });

  const inUse = q.instruments.length + q.own.length;
  fill(body,
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Questionnaire after the chat"),
      h("p", { class: "muted" }, "Questions people answer after the chat, about the chatbot. Real users see them after the satisfaction rating on the shared chat link; for simulated users, tick “Simulated users fill in the questionnaire” when you start a simulation (Create interactions → Simulate conversations), and they answer in character. Scores appear under Results → Measures and on each conversation's page."),
      h("label", { class: "check", for: "qn-real" }, realUsers, " Show it to real users after the chat"),
      h("div", { class: "field" }, h("label", { for: "qn-intro" }, "Introduction shown above the questions"), intro),
      h("p", { class: "small muted" }, inUse ? `In use: ${[...q.instruments.map((k) => instruments[k].name), ...(q.own.length ? [`${q.own.length} question${q.own.length === 1 ? "" : "s"} of your own`] : [])].join(", ")}.` : "Nothing chosen yet: tick a standard questionnaire below, or add your own questions.")),
    h("h2", { class: "section-title" }, "Standard questionnaires"),
    h("p", { class: "muted" }, "Shown in this order. People can leave items out; a score is only given when every item asked is answered."),
    instrumentCards,
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Your own questions"),
      h("p", { class: "muted small" }, "Shown after the standard questionnaires, in this order. Rating scales are averaged under Results; yes/no and multiple-choice answers are shown as percentages; open answers are on each conversation's page."),
      emptyOwn,
      ownList,
      addButtons),
    h("div", { class: "row qn-save" }, save, h("span", { class: "small muted" }, "Changes take effect for new chats once saved."), h("span", { class: "spacer" }),
      q.instruments.length || q.own.length ? h("button", { class: "link-button danger", onclick: async () => {
        if (!(await confirmDialog("Remove all questions? Answers already given are kept.", "Remove all"))) return;
        try {
          await api("PUT", `/api/projects/${projectId}/questionnaire`, { questionnaire: { instruments: [], own: [], removed: {} } });
          dirty = false;
          reload();
        } catch (err) {
          fail(err);
        }
      } }, "Remove all questions") : null));
}
