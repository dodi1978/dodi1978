// Chat → Questionnaire: the questions real users (and, if chosen, simulated users) answer
// after the chat. Standard instruments with editable wording, and your own questions.

import { h, api, toast, fail, fill, busy, confirmDialog } from "./ui.js";

export async function questionnaireTab(body, projectId) {
  const data = await api("GET", `/api/projects/${projectId}/questionnaire`);
  const { instruments, ownTypes } = data;
  const q = data.questionnaire;
  const reload = () => questionnaireTab(body, projectId).catch(fail);

  const realUsers = h("input", { type: "checkbox", id: "qn-real", checked: q.realUsers });
  const intro = h("textarea", { id: "qn-intro", rows: 2, maxlength: 1000 }, q.intro);

  // Standard instruments: tick to use; wording editable.
  const instrumentCards = Object.entries(instruments).map(([key, def]) => {
    const on = h("input", { type: "checkbox", class: "qn-use", value: key, checked: q.instruments.includes(key), style: "width:auto" });
    const current = q.wording?.[key] ?? def.items;
    const fields = current.map((t, i) => h("div", { class: "qn-item" },
      h("label", { for: `qn-${key}-${i}`, class: "small muted" }, `Item ${i + 1}${def.factors ? ` · ${def.factors.find((f) => f.items.includes(i))?.name ?? ""}` : ""}`),
      h("input", { id: `qn-${key}-${i}`, class: `qn-w-${key}`, value: t, maxlength: 400 })));
    const edited = Boolean(q.wording?.[key]);
    return h("div", { class: "card qn-instrument" },
      h("label", { class: "check qn-title" }, on, h("strong", {}, def.name), h("span", { class: "small muted" }, ` · ${def.items.length} items, 1–${def.points}`)),
      h("p", { class: "small muted" }, def.source),
      h("p", { class: "small" }, h("strong", {}, "Scoring: "), def.scoring),
      def.checkWording ? h("p", { class: "notice small" }, "Please check this wording against your copy of the published scale before you use it: it could not be checked against the original paper here. You can correct any item below.") : null,
      h("details", { open: edited || undefined },
        h("summary", {}, edited ? "Wording (edited)" : "Wording (as published; you can edit it, e.g. “system” → “chatbot”)"),
        h("p", { class: "hint" }, "Keep each item's order and meaning: the scoring depends on it."),
        fields,
        h("button", { type: "button", class: "link-button small", onclick: () => {
          def.items.forEach((t, i) => { document.getElementById(`qn-${key}-${i}`).value = t; });
        } }, "Reset to the published wording")));
  });

  // Your own questions.
  const ownList = h("div", { class: "qn-own" });
  const ownRow = (o = { text: "", type: "likert5", options: [] }) => {
    const textInput = h("input", { class: "qo-text", value: o.text, placeholder: "e.g. The chatbot treated me with respect.", maxlength: 500, "aria-label": "Question" });
    const type = h("select", { class: "qo-type", "aria-label": "Answer type" }, Object.entries(ownTypes).map(([k, l]) => h("option", { value: k, selected: k === o.type }, l)));
    const options = h("input", { class: "qo-options", value: (o.options ?? []).join("; "), placeholder: "Options, separated by ;", "aria-label": "Options" });
    const showOptions = () => { options.style.display = type.value === "choice" ? "" : "none"; };
    type.addEventListener("change", showOptions);
    showOptions();
    const row = h("div", { class: "qo-row", "data-id": o.id ?? "" }, textInput, type, options,
      h("button", { type: "button", class: "link-button danger", onclick: () => row.remove() }, "Remove"));
    return row;
  };
  for (const o of q.own) ownList.append(ownRow(o));

  const collect = () => ({
    realUsers: realUsers.checked,
    intro: intro.value,
    instruments: [...body.querySelectorAll(".qn-use:checked")].map((c) => c.value),
    wording: Object.fromEntries(Object.keys(instruments).map((k) => [k, [...body.querySelectorAll(`.qn-w-${k}`)].map((i) => i.value)])),
    own: [...ownList.querySelectorAll(".qo-row")].map((r) => ({
      id: r.dataset.id || undefined,
      text: r.querySelector(".qo-text").value,
      type: r.querySelector(".qo-type").value,
      options: r.querySelector(".qo-options").value.split(";").map((x) => x.trim()).filter(Boolean),
    })),
  });
  const save = h("button", { class: "primary", onclick: async () => {
    const done = busy(save, "Saving…");
    try {
      const r = await api("PUT", `/api/projects/${projectId}/questionnaire`, { questionnaire: collect() });
      const dropped = collect().own.filter((o) => o.text.trim()).length - r.questionnaire.own.length;
      toast(dropped > 0 ? "Saved. Questions without text, or choices with fewer than two options, were left out." : "Questionnaire saved.");
      reload();
    } catch (err) {
      fail(err);
      done();
    }
  } }, "Save questionnaire");

  const inUse = q.instruments.length + q.own.length;
  fill(body,
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Questionnaire after the chat"),
      h("p", { class: "muted" }, "Questions people answer after the chat, about the chatbot. Real users see them after the satisfaction rating on the shared chat link; for simulated users, tick “Simulated users fill in the questionnaire” when you start a simulation (Create interactions → Simulate conversations), and they answer in character. Scores appear under Results → Measures and on each conversation's page."),
      h("label", { class: "check", for: "qn-real" }, realUsers, " Show it to real users after the chat"),
      h("div", { class: "field" }, h("label", { for: "qn-intro" }, "Introduction shown above the questions"), intro),
      h("p", { class: "small muted" }, inUse ? `In use: ${[...q.instruments.map((k) => instruments[k].name), ...(q.own.length ? [`${q.own.length} of your own question${q.own.length === 1 ? "" : "s"}`] : [])].join(", ")}.` : "Nothing chosen yet: tick a standard questionnaire below, or add your own questions.")),
    h("h2", { class: "section-title" }, "Standard questionnaires"),
    h("p", { class: "muted" }, "Shown in this order. People can leave items out; a score is only given when every item of that questionnaire is answered."),
    instrumentCards,
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Your own questions"),
      h("p", { class: "muted small" }, "Shown after the standard questionnaires. Agreement and scale answers are averaged under Results; yes/no and options are shown as percentages; free text is on each conversation's page."),
      ownList,
      h("button", { type: "button", onclick: () => ownList.append(ownRow()) }, "+ Question")),
    h("div", { class: "row qn-save" }, save, h("span", { class: "spacer" }),
      q.instruments.length || q.own.length ? h("button", { class: "link-button danger", onclick: async () => {
        if (!(await confirmDialog("Remove all questions? Answers already given are kept.", "Remove all"))) return;
        try {
          await api("PUT", `/api/projects/${projectId}/questionnaire`, { questionnaire: { instruments: [], own: [] } });
          reload();
        } catch (err) {
          fail(err);
        }
      } }, "Remove all questions") : null));
}
