// The Exports tab: every export in one place (data, setup, results, questionnaires, code
// sets, NVivo, a complete archive), and the export history.

import { h, api, fail, fill, plural, when, confirmDialog, toast } from "./ui.js";

const TYPES = [["real", "Real users"], ["simulated", "Simulated"], ["single_question", "Test questions"], ["live", "Test chats"], ["written", "Written"], ["imported", "Imported"]];
const query = () => new URLSearchParams(location.hash.split("?")[1] || "");
const size = (bytes) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export async function exportsTab(body, projectId) {
  const params = query();
  const [{ sets }, { questionnaires }, { personas }, { versions }, { runs }, { exports: history }] = await Promise.all([
    api("GET", `/api/projects/${projectId}/code-sets`),
    api("GET", `/api/projects/${projectId}/questionnaires`),
    api("GET", `/api/projects/${projectId}/personas`),
    api("GET", `/api/projects/${projectId}/bot`),
    api("GET", `/api/projects/${projectId}/runs`),
    api("GET", `/api/projects/${projectId}/exports`),
  ]);
  const reload = () => exportsTab(body, projectId).catch(fail);
  const filters = Object.fromEntries(["kind", "personaId", "versionId", "runId", "questionnaireId"].map((k) => [k, params.get(k) ?? ""]));
  const nav = (changes) => {
    const p = new URLSearchParams(Object.entries({ ...filters, ...changes }).filter(([, v]) => v));
    location.hash = `#/p/${projectId}/exports${[...p].length ? `?${p}` : ""}`;
  };
  const qs = (extra = {}, withFilters = true) => new URLSearchParams(Object.entries({ ...(withFilters ? filters : {}), ...extra }).filter(([, v]) => v)).toString();
  // Downloads go through a link; the history updates a moment later.
  const link = (path, extra, label, cls = "link-button", withFilters = false) => h("a", { class: cls, href: `${path}${qs(extra, withFilters) ? `?${qs(extra, withFilters)}` : ""}`, download: "", onclick: () => { toast("Preparing the download…"); setTimeout(reload, 2500); } }, label);
  const sel = (key, label, options) => h("div", { class: "field" }, h("label", { for: `ex-${key}` }, label),
    h("select", { id: `ex-${key}`, onchange: (e) => nav({ [key]: e.target.value }) }, h("option", { value: "" }, "All"), options.map(([v, l]) => h("option", { value: v, selected: v === filters[key] }, l))));

  const level = h("select", { id: "ex-level" },
    [["conversations", "Conversations (one row each)"], ["messages", "Messages (one row each)"], ["codes", "Codes applied (one row per code)"], ["passages", "Passages given to the bot"], ["questionnaire", "Questionnaire answers"], ["codebook", "Codebook"]].map(([v, l]) => h("option", { value: v }, l)));
  const csvLink = link(`/api/projects/${projectId}/export`, {}, "Download CSV", "button", true);
  const setCsv = () => { csvLink.href = `/api/projects/${projectId}/export?${qs({ format: "csv", level: level.value })}`; };
  level.addEventListener("change", setCsv);
  setCsv();

  const card = (title, intro, ...rest) => h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, title), intro ? h("p", { class: "muted" }, intro) : null, ...rest);
  const row = (name, note, ...links) => h("tr", {}, h("td", {}, h("strong", {}, name), note ? h("div", { class: "small muted" }, note) : null), h("td", {}, h("div", { class: "row export-links" }, links)));

  const historyRows = history.map((x) => h("tr", {},
    h("td", { class: "small" }, when(x.createdAt)),
    h("td", {}, h("strong", {}, x.label), x.details ? h("div", { class: "small muted" }, x.details) : null),
    h("td", { class: "small" }, x.fileName, h("div", { class: "muted" }, size(x.bytes))),
    h("td", {}, h("a", { class: "link-button", href: x.path, download: "", title: "Makes the same export again, with the data as it is now", onclick: () => setTimeout(reload, 2500) }, "Download again"))));

  fill(body,
    card("Exports", "Everything in this project can be exported: the data (conversations, messages, codes, passages, questionnaire answers), the setup (chatbot, documents, personas, framework, questionnaires, chat settings, runs), the results tables, and the code sets. Each tab also has an Export button for what it shows. Every export is listed in the history below.",
      h("div", { class: "row export-links" },
        link(`/api/projects/${projectId}/export/archive`, {}, "Download the complete archive (.zip)", "button primary"),
        h("span", { class: "small muted" }, "All the data and the setup as Excel, the NVivo package and every code set, in one zip."))),
    card("Data",
      "Conversations and everything recorded about them. The filters apply to the Excel workbook, the CSV files and the NVivo package.",
      h("div", { class: "grid-4 filters" },
        sel("kind", "Type", TYPES),
        sel("personaId", "Persona", personas.map((p) => [p.id, p.name])),
        sel("versionId", "Bot version", versions.map((v) => [v.id, `v${v.versionNo}${v.label ? ` – ${v.label}` : ""}`])),
        sel("runId", "Run", runs.map((r) => [r.id, r.label]))),
      h("div", { class: "grid-4" }, sel("questionnaireId", "Questionnaire answered", questionnaires.map((q) => [q.id, q.title]))),
      h("ul", { class: "small export-list" },
        h("li", {}, h("strong", {}, "Excel workbook: "), "About, Conversations, Messages, Codes, Passages, one sheet per questionnaire, and Codebook, with your and the AI's codes as columns for statistics."),
        h("li", {}, h("strong", {}, "NVivo package: "), "a text document per conversation, a classification sheet, the code sets as a REFI-QDA codebook (NVivo, ATLAS.ti, MAXQDA) and a step-by-step guide.")),
      h("div", { class: "row export-links" },
        link(`/api/projects/${projectId}/export`, { format: "xlsx" }, "Download Excel workbook", "button primary", true),
        link(`/api/projects/${projectId}/export/nvivo`, {}, "Download NVivo package (.zip)", "button", true)),
      h("div", { class: "row export-links", style: "margin-top:0.8rem" }, h("label", { for: "ex-level", class: "small" }, "Or one sheet as CSV:"), level, csvLink)),
    card("Project setup", "How the project is set up, e.g. for a methods section or an appendix.",
      h("div", { class: "table-wrap" }, h("table", {}, h("tbody", {},
        row("Everything", "All of the below, as one workbook or one JSON file",
          link(`/api/projects/${projectId}/export/setup`, {}, "Excel"), link(`/api/projects/${projectId}/export/setup`, { format: "json" }, "JSON")),
        row("Chatbot", "Bot versions with their instructions and settings, documents, knowledge base passages",
          link(`/api/projects/${projectId}/export/setup`, { part: "bot" }, "Excel"), link(`/api/projects/${projectId}/export/setup`, { part: "bot", format: "json" }, "JSON")),
        row("Personas and rapport framework", `${plural(personas.length, "persona")}`,
          link(`/api/projects/${projectId}/export/setup`, { part: "personas" }, "Excel"), link(`/api/projects/${projectId}/export/setup`, { part: "personas", format: "csv" }, "CSV"), link(`/api/projects/${projectId}/export/setup`, { part: "personas", format: "json" }, "JSON")),
        row("Real-user chat settings and runs", "Consent and information texts, limits, the questionnaire after the chat, and each run's settings",
          link(`/api/projects/${projectId}/export/setup`, { part: "chat" }, "Excel"), link(`/api/projects/${projectId}/export/setup`, { part: "chat", format: "json" }, "JSON")))))),
    card("Results", "The results tables as shown under Results. For other choices (groups, coders, a questionnaire), use the Export button on each Results page.",
      h("div", { class: "table-wrap" }, h("table", {}, h("tbody", {},
        row("Measures", "From the records, judged (coded) and questionnaire, for all interactions",
          link(`/api/projects/${projectId}/results/measures/export`, {}, "Excel"), link(`/api/projects/${projectId}/results/measures/export`, { format: "csv" }, "CSV")),
        ...sets.flatMap((s) => [
          row(`Coded results: ${s.name}`, "Counts and percentages, yours and the AI's side by side",
            link(`/api/code-sets/${s.id}/by-group/export`, { coder: "both" }, "Excel"), link(`/api/code-sets/${s.id}/by-group/export`, { coder: "both", format: "csv" }, "CSV")),
          row(`Agreement: ${s.name}`, "Kappa per code, and the disagreements",
            link(`/api/code-sets/${s.id}/agreement/export`, {}, "Excel"), link(`/api/code-sets/${s.id}/agreement/export`, { format: "csv", table: "1" }, "Disagreements (CSV)")),
        ]))))),
    card("Questionnaires", null,
      questionnaires.length
        ? h("div", { class: "table-wrap" }, h("table", {}, h("tbody", {}, questionnaires.map((q) => row(q.title, `${plural(q.questions.length, "question")} · answered ${q.answered}×`,
          link(`/api/questionnaires/${q.id}/export`, {}, "Questions (Excel)"), link(`/api/questionnaires/${q.id}/export`, { format: "csv" }, "Questions (CSV)"),
          link(`/api/questionnaires/${q.id}/export`, { part: "answers" }, "Answers (Excel)"), link(`/api/questionnaires/${q.id}/export`, { part: "answers", format: "csv" }, "Answers (CSV)"))))))
        : h("p", { class: "small muted" }, "No questionnaires yet.")),
    card("Code sets", "The Workbench file can be imported into another project, or by a colleague (Coding → Codebook → Import a code set file); the REFI-QDA codebook opens in NVivo, ATLAS.ti and MAXQDA; the spreadsheet is a readable codebook.",
      sets.length
        ? h("div", { class: "table-wrap" }, h("table", {}, h("tbody", {}, sets.map((s) => row(s.name, plural(s.codes.length, "code"),
          link(`/api/code-sets/${s.id}/export`, { format: "workbench" }, "Workbench file (.json)"), link(`/api/code-sets/${s.id}/export`, { format: "qdc" }, "REFI-QDA codebook (.qdc)"), link(`/api/code-sets/${s.id}/export`, { format: "xlsx" }, "Spreadsheet (.xlsx)"))))))
        : h("p", { class: "small muted" }, "No code sets yet.")),
    card("What is not included",
      null,
      h("ul", { class: "small export-gaps" },
        h("li", {}, "The coding done in the Workbench cannot be carried into NVivo, ATLAS.ti or MAXQDA (they cannot import it); it is in the Excel workbook (Codes sheet and code columns)."),
        h("li", {}, "The passphrase, the secret address of the real-user chat link, API keys and the search embeddings (numbers used for meaning-based search) are left out on purpose."),
        h("li", {}, "Exports are files to analyse or archive; they cannot be imported back into the Workbench as a whole project (code sets can)."),
        h("li", {}, "Very large projects may be too big for one download (the server sends at most about 6 MB); use the filters to export the data in parts."))),
    h("div", { class: "card" },
      h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Export history"), h("span", { class: "spacer" }),
        history.length ? h("button", { class: "link-button danger", onclick: async () => {
          if (!(await confirmDialog("Clear the export history? The files you downloaded are not affected.", "Clear"))) return;
          try {
            await api("DELETE", `/api/projects/${projectId}/exports`);
            reload();
          } catch (err) {
            fail(err);
          }
        } }, "Clear history") : null),
      h("p", { class: "small muted" }, "Every export from this project, from this tab or from the Export buttons on the other tabs. “Download again” makes the same export with the data as it is now."),
      history.length
        ? h("div", { class: "table-wrap" }, h("table", { class: "export-history" },
          h("thead", {}, h("tr", {}, h("th", {}, "When"), h("th", {}, "What"), h("th", {}, "File"), h("th", {}, h("span", { class: "visually-hidden" }, "Download again")))),
          h("tbody", {}, historyRows)))
        : h("p", { class: "muted" }, "Nothing exported yet.")));
}
