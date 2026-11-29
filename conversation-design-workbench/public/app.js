// Conversation Design Workbench: browser side. Plain JavaScript, no build step.

import { state, h, api, toast, fail, when, money, plural, setCrumbs, fill, render, busy, confirmDialog, showDialog, passageView, messageView, exportMenu } from "./ui.js";
import { interactionsTab, createTab, createNav } from "./interactions.js";
import { resultsTab } from "./results.js";
import { questionnairesTab } from "./questionnaire.js";
import { exportsTab } from "./exports.js";
import { codingTab } from "./coding.js";

const app = document.getElementById("app");
const logoutButton = document.getElementById("logout");
let session = null;

// ---------- login ----------

function showLogin(message) {
  logoutButton.hidden = true;
  setCrumbs();
  const input = h("input", { type: "password", id: "passphrase", autocomplete: "current-password", required: true });
  const error = h("p", { class: "notice danger", hidden: !message || /Please enter/.test(message) }, message || "");
  const button = h("button", { class: "primary", type: "submit" }, "Open workbench");
  const form = h("form", { class: "card login", onsubmit: async (e) => {
    e.preventDefault();
    const done = busy(button, "Checking…");
    try {
      await api("POST", "/api/login", { passphrase: input.value });
      session = null;
      route();
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message;
    } finally {
      done();
    }
  } },
    h("h1", {}, "Conversation Design Workbench"),
    h("p", { class: "muted" }, "Enter the workbench passphrase."),
    error,
    h("div", { class: "field" }, h("label", { for: "passphrase" }, "Passphrase"), input),
    button,
  );
  render(form);
  input.focus();
}

state.onUnauthorized = showLogin;

logoutButton.addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  session = null;
  showLogin();
});

// ---------- projects list ----------

async function projectsPage() {
  setCrumbs("Projects");
  const { projects } = await api("GET", "/api/projects");
  const name = h("input", { id: "new-name", placeholder: "e.g. Library chatbot – politeness study", maxlength: 200 });
  const description = h("input", { id: "new-desc", placeholder: "Optional", maxlength: 2000 });
  const create = h("button", { class: "primary", type: "submit" }, "Create project");
  const form = h("form", { class: "card", onsubmit: async (e) => {
    e.preventDefault();
    const done = busy(create, "Creating…");
    try {
      const { project } = await api("POST", "/api/projects", { name: name.value, description: description.value });
      location.hash = `#/p/${project.id}/design/rag`;
    } catch (err) {
      fail(err);
    } finally {
      done();
    }
  } },
    h("h2", {}, "New project"),
    h("div", { class: "grid-2" },
      h("div", { class: "field" }, h("label", { for: "new-name" }, "Name"), name),
      h("div", { class: "field" }, h("label", { for: "new-desc" }, "Description"), description)),
    create,
  );

  const cards = projects.map((p) => h("div", { class: "card project-card" },
    h("a", { class: "title", href: `#/p/${p.id}` }, p.name),
    p.description ? h("div", { class: "muted small" }, p.description) : null,
    h("div", { class: "small muted" }, `${plural(p.documentCount, "document")} · ${plural(p.conversationCount, "conversation")}`),
    h("div", { class: "small muted" }, `Updated ${when(p.updatedAt)}`),
    h("div", { class: "row" },
      h("a", { class: "button", href: `#/p/${p.id}` }, "Open"),
      h("button", { onclick: async (e) => {
        const done = busy(e.target, "Copying…");
        try {
          await api("POST", `/api/projects/${p.id}/duplicate`);
          toast("Project copied (documents and bot versions, not conversations).");
          projectsPage().catch(fail);
        } catch (err) {
          fail(err);
          done();
        }
      } }, "Duplicate"),
      h("button", { class: "link-button danger", onclick: async () => {
        if (!(await confirmDialog(`Delete “${p.name}” and everything in it? This cannot be undone.`))) return;
        try {
          await api("DELETE", `/api/projects/${p.id}`);
          toast("Project deleted.");
          projectsPage().catch(fail);
        } catch (err) {
          fail(err);
        }
      } }, "Delete")),
  ));

  render(
    h("h1", {}, "Projects"),
    h("p", { class: "muted" }, "Each project holds its own chatbot, documents and conversations."),
    form,
    projects.length ? h("div", { class: "project-list" }, cards) : h("div", { class: "card empty" }, "No projects yet. Create your first one above."),
  );
}

// ---------- project shell ----------

const TABS = [
  ["overview", "Overview"],
  ["setup", "Study setup"],
  ["interactions", "Interactions"],
  ["coding", "Coding"],
  ["results", "Results"],
  ["exports", "Exports"],
];

// Addresses from before the menu was reorganised still work: the new address, or null.
function movedTo(tab, extra) {
  const rest = (from) => (extra.slice(from).length ? `/${extra.slice(from).join("/")}` : "");
  switch (tab) {
    case "documents": return "setup/rag";
    case "bot": return "setup/settings";
    case "design": return `setup/${extra[0] === "settings" ? "settings" : "rag"}`;
    case "chat":
      if (extra[0] === "test") return `interactions/create/test${rest(1)}`;
      if (extra[0] === "questionnaire") return "setup/questionnaires";
      if (extra[0] && extra[0] !== "real") return `interactions/create/test${rest(0)}`;
      return "setup/chat";
    case "questionnaires": return `setup/questionnaires${rest(0)}`;
    case "create": return `interactions/create${rest(0)}`;
    case "simulate": return "interactions/create/simulate";
    case "personas": return `interactions/create/personas${rest(0)}`;
    default: return null;
  }
}

async function projectPage(projectId, tab, extra) {
  const moved = movedTo(tab, extra ?? []);
  if (moved) {
    location.replace(`#/p/${projectId}/${moved}${location.hash.includes("?") ? `?${location.hash.split("?")[1]}` : ""}`);
    return;
  }
  const data = await api("GET", `/api/projects/${projectId}`);
  const { project } = data;
  setCrumbs({ href: "#/", label: "Projects" }, { href: `#/p/${projectId}`, label: project.name }, TABS.find(([k]) => k === tab)?.[1] ?? "");
  const tabs = h("nav", { class: "tabs", "aria-label": "Project sections" },
    TABS.map(([key, label]) => h("a", { href: `#/p/${projectId}/${key}`, class: key === tab ? "active" : "", "aria-current": key === tab ? "page" : null }, label)));
  const body = h("div");
  render(h("h1", {}, project.name), tabs, body);
  const pages = { overview: overviewTab, setup: setupTab, interactions: interactionsArea, coding: codingTab, results: resultsTab, exports: exportsTab };
  await (pages[tab] ?? overviewTab)(body, projectId, data, extra);
}

// "Study setup": what you prepare before collecting data: the knowledge base, the bot's
// settings, the chat link for participants, and the questionnaires.
const SETUP_PARTS = [["rag", "Knowledge base"], ["settings", "Bot settings"], ["chat", "Participant chat"], ["questionnaires", "Questionnaires"]];

async function setupTab(body, projectId, data, extra = []) {
  const part = SETUP_PARTS.some(([k]) => k === extra[0]) ? extra[0] : "rag";
  const inner = h("div");
  fill(body,
    h("nav", { class: "subtabs", "aria-label": "Study setup sections" },
      SETUP_PARTS.map(([key, label]) => h("a", { href: `#/p/${projectId}/setup/${key}`, class: key === part ? "active" : "", "aria-current": key === part ? "page" : null }, label))),
    part === "rag" || part === "settings"
      ? h("div", { class: "row export-bar" }, h("span", { class: "spacer" }), exportMenu([
        ["Chatbot (Excel)", `/api/projects/${projectId}/export/setup?part=bot`, "Bot versions and instructions, documents, knowledge base passages"],
        ["Chatbot (JSON)", `/api/projects/${projectId}/export/setup?part=bot&format=json`],
      ]))
      : null,
    inner);
  if (part === "settings") await botTab(inner, projectId, data);
  else if (part === "chat") await realChatTab(inner, projectId);
  else if (part === "questionnaires") await questionnairesTab(inner, projectId, data, extra.slice(1));
  else await documentsTab(inner, projectId, data);
}

// "Interactions": all interactions, and the ways to create them (personas, simulations,
// test questions, test chat, writing and importing).
async function interactionsArea(body, projectId, data, extra = []) {
  const creating = extra[0] === "create";
  const inner = h("div");
  fill(body,
    h("nav", { class: "subtabs", "aria-label": "Interactions sections" },
      [["", "All interactions"], ["create", "Create interactions"]].map(([key, label]) => h("a", {
        href: `#/p/${projectId}/interactions${key ? `/${key}` : ""}`, class: (key === "create") === creating ? "active" : "", "aria-current": (key === "create") === creating ? "page" : null,
      }, label))),
    inner);
  if (!creating) return interactionsTab(inner, projectId, data, extra);
  if (extra[1] === "test") {
    const testArea = h("div");
    inner.classList.add("nested-tabs");
    fill(inner, createNav(projectId, "test"), testArea);
    return testChatTab(testArea, projectId, extra.slice(2));
  }
  return createTab(inner, projectId, data, extra.slice(1));
}


function setupNotices() {
  const notes = [];
  if (!session?.claude) notes.push(h("div", { class: "notice warn" }, "Claude is not set up yet, so the chatbot cannot answer. Add ANTHROPIC_API_KEY to the site's environment variables (see DEPLOY.md)."));
  if (!session?.voyage) notes.push(h("div", { class: "notice warn" }, "Meaning-based search is not set up yet, so the chatbot uses keyword search. Add VOYAGE_API_KEY to switch it on (see DEPLOY.md)."));
  return notes;
}

// ---------- overview ----------

// The project's steps, in order, with where each one stands and a link to it.
function projectSteps(projectId, counts, share) {
  const n = (v, word) => plural(v, word);
  const P = (path) => `#/p/${projectId}/${path}`;
  return [
    ["Study setup", [
      { done: counts.documents > 0, title: "Add documents to the knowledge base", detail: counts.documents ? `${n(counts.documents, "document")}, ${counts.embedded} of ${counts.passages} passages indexed` : "The bot answers from these.", href: P("setup/rag") },
      { done: counts.own_instructions > 0, title: "Write the bot's instructions and save a version", detail: counts.own_instructions ? `${n(counts.versions, "version")} saved` : "The bot still has the starting instructions.", href: P("setup/settings") },
      { done: counts.questionnaires > 0, optional: true, title: "Put together a questionnaire", detail: counts.questionnaires ? n(counts.questionnaires, "questionnaire") : "For after the chat: BUS-11, SUS, UMUX-LITE items and your own questions.", href: P("setup/questionnaires") },
      { done: share.enabled, optional: true, title: "Switch on the chat link for participants", detail: share.enabled ? `Switched on${share.questionnaire ? ", with a questionnaire" : ""}; ${n(counts.real_users, "real-user chat")} so far` : "Only if you collect chats with real users.", href: P("setup/chat") },
    ]],
    ["Interactions", [
      { done: counts.personas > 0, optional: true, title: "Create personas", detail: counts.personas ? n(counts.personas, "persona") : "Needed for simulated conversations.", href: P("interactions/create/personas") },
      { done: counts.conversations > 0, title: "Create or collect interactions", detail: counts.conversations ? `${n(counts.conversations, "interaction")}${counts.real_users ? `, ${counts.real_users} with real users` : ""}` : "Simulate conversations, run test questions, chat yourself, write or import transcripts, or collect real users' chats.", href: counts.conversations ? P("interactions") : P("interactions/create/simulate") },
    ]],
    ["Analysis", [
      { done: counts.code_sets > 0, title: "Choose or build code sets", detail: counts.code_sets ? n(counts.code_sets, "code set") : "From the library, your own library, a file, or start empty.", href: P("coding/codebook") },
      { done: counts.coded_by_you > 0, title: "Code by hand", detail: counts.coded_by_you ? `${n(counts.coded_by_you, "item")} coded by you` : "Mark some as examples for the AI.", href: P("coding/hand") },
      { done: counts.coded_by_ai > 0, optional: true, title: "Code with AI", detail: counts.coded_by_ai ? `${n(counts.coded_by_ai, "item")} coded by the AI` : "The AI codes with your definitions and examples.", href: P("coding/ai") },
      { done: counts.coded_by_both > 0, optional: true, title: "Check agreement between you and the AI", detail: counts.coded_by_both ? `${n(counts.coded_by_both, "item")} coded by both` : "Code the same items by hand and by AI first.", href: P("results/agreement") },
      { done: false, neutral: true, title: "Look at the results", detail: "Measures, coded results, agreement, find & read.", href: P("results/measures") },
      { done: counts.exports > 0, optional: true, title: "Export", detail: counts.exports ? `${n(counts.exports, "export")} so far` : "Excel, CSV, NVivo, or the complete archive.", href: P("exports") },
    ]],
  ];
}

function stepsCard(projectId, counts, share) {
  const groups = projectSteps(projectId, counts, share);
  const all = groups.flatMap(([, list]) => list).filter((x) => !x.neutral);
  const next = all.find((x) => !x.done && !x.optional);
  return h("div", { class: "card steps-card" },
    h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Your project, step by step"), h("span", { class: "spacer" }),
      h("span", { class: "small muted" }, `${all.filter((x) => x.done).length} of ${all.length} steps done`)),
    next ? h("p", {}, "Next: ", h("a", { href: next.href }, next.title)) : h("p", { class: "muted" }, "All the main steps are done. Use Results and Exports for your analysis."),
    h("div", { class: "steps-groups" }, groups.map(([name, list]) => h("div", { class: "steps-group" },
      h("h3", {}, name),
      h("ol", { class: "steps" }, list.map((x) => h("li", { class: `${x.done ? "is-done" : ""}${x.optional ? " is-optional" : ""}${x === next ? " is-next" : ""}${x.neutral ? " is-neutral" : ""}` },
        h("span", { class: "step-mark", "aria-hidden": "true" }, x.done ? "✓" : x.neutral ? "→" : ""),
        h("div", {},
          h("a", { href: x.href }, x.title), x.optional ? h("span", { class: "small muted" }, " (optional)") : null,
          h("div", { class: "small muted" }, x.done ? `Done: ${x.detail}` : x.detail),
          h("span", { class: "visually-hidden" }, x.done ? "Done." : x.optional ? "Optional, not done." : "Not done yet.")))))))));
}

async function overviewTab(body, projectId, { project, counts, share, recent, usage }) {
  const name = h("input", { id: "p-name", value: project.name, maxlength: 200 });
  const description = h("textarea", { id: "p-desc", maxlength: 2000 }, project.description);
  const save = h("button", { class: "primary", type: "submit" }, "Save");
  const stats = [
    [counts.documents, "documents"],
    [counts.passages, `passages (${counts.embedded} indexed for meaning search)`],
    [counts.versions, "bot versions"],
    [counts.conversations, `conversations (${counts.messages} messages)`],
  ];
  fill(body, 
    ...setupNotices(),
    stepsCard(projectId, counts, share ?? { enabled: false, questionnaire: false }),
    h("div", { class: "grid-4", style: "margin-top:1rem" }, stats.map(([v, l]) => h("div", { class: "stat" }, h("div", { class: "value" }, v), h("div", { class: "label" }, l)))),
    h("div", { class: "grid-2", style: "margin-top:1rem" },
      h("form", { class: "card", onsubmit: async (e) => {
        e.preventDefault();
        const done = busy(save, "Saving…");
        try {
          await api("PATCH", `/api/projects/${projectId}`, { name: name.value, description: description.value });
          toast("Saved.");
          route();
        } catch (err) {
          fail(err);
        } finally {
          done();
        }
      } },
        h("h2", {}, "Project details"),
        h("div", { class: "field" }, h("label", { for: "p-name" }, "Name"), name),
        h("div", { class: "field" }, h("label", { for: "p-desc" }, "Description"), description),
        save),
      h("div", {},
        h("div", { class: "card" },
          h("h2", {}, "API use and cost"),
          h("p", {}, h("strong", {}, money(usage.totalUsd)), h("span", { class: "muted" }, " estimated so far in this project")),
          usage.rows.length
            ? h("div", { class: "table-wrap" }, h("table", {},
                h("thead", {}, h("tr", {}, h("th", {}, "Service"), h("th", {}, "Use"), h("th", {}, "Calls"), h("th", {}, "Tokens"), h("th", {}, "Cost"))),
                h("tbody", {}, usage.rows.map((r) => h("tr", {},
                  h("td", {}, r.provider === "anthropic" ? "Claude" : "Voyage AI"), h("td", {}, r.kind), h("td", {}, r.calls),
                  h("td", {}, (r.input_tokens + r.output_tokens).toLocaleString("en-GB")), h("td", {}, money(r.cost_usd)))))))
            : h("p", { class: "muted" }, "Nothing used yet."),
          h("p", { class: "hint" }, "Estimates from list prices. Voyage AI's first 200 million tokens are free, so those costs are usually zero in practice. Your provider dashboards show the actual bill.")),
        h("div", { class: "card" },
          h("h2", {}, "Recent activity"),
          recent.length
            ? h("ul", {}, recent.map((r) => h("li", {}, h("span", { class: "badge" }, r.type), " ", r.name, h("span", { class: "muted small" }, ` · ${when(r.at)}`))))
            : h("p", { class: "muted" }, "Nothing yet. Start by adding documents.")),
      )),
  );
}

// ---------- documents ----------

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

async function documentsTab(body, projectId, overview, _extra, { autoIndex = false } = {}) {
  const { documents } = await api("GET", `/api/projects/${projectId}/documents`);
  const pending = documents.reduce((n, d) => n + d.chunkCount - d.embeddedCount, 0);

  // Add documents
  let mode = "file";
  const fileInput = h("input", { type: "file", id: "doc-file", multiple: true, accept: ".pdf,.docx,.txt,.md,.html,.htm,.csv" });
  const urlInput = h("input", { type: "url", id: "doc-url", placeholder: "https://…" });
  const pasteTitle = h("input", { id: "doc-title", placeholder: "Title" });
  const pasteText = h("textarea", { id: "doc-text", placeholder: "Paste text here", rows: 8 });
  const panes = {
    file: h("div", { class: "field" }, h("label", { for: "doc-file" }, "Files"), fileInput, h("div", { class: "hint" }, "PDF, Word (.docx), text, Markdown or HTML. Up to 4 MB each. Scanned PDFs need text recognition first.")),
    url: h("div", { class: "field" }, h("label", { for: "doc-url" }, "Web page address"), urlInput),
    paste: h("div", {}, h("div", { class: "field" }, h("label", { for: "doc-title" }, "Title"), pasteTitle), h("div", { class: "field" }, h("label", { for: "doc-text" }, "Text"), pasteText)),
  };
  const paneHolder = h("div", {}, panes.file);
  const modeButtons = [["file", "Upload files"], ["url", "From a web page"], ["paste", "Paste text"]].map(([key, label]) =>
    h("button", { type: "button", "aria-pressed": String(key === mode), onclick: () => {
      mode = key;
      modeButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === key)));
      fill(paneHolder, panes[key]);
    }, "data-key": key }, label));
  const addButton = h("button", { class: "primary", type: "submit" }, "Add");
  const status = h("div", { class: "small muted" });

  const addForm = h("form", { class: "card", onsubmit: async (e) => {
    e.preventDefault();
    const done = busy(addButton, "Adding…");
    try {
      if (mode === "file") {
        const files = [...fileInput.files];
        if (!files.length) throw new Error("Choose at least one file.");
        for (const [i, file] of files.entries()) {
          status.textContent = `Reading ${file.name} (${i + 1} of ${files.length})…`;
          if (file.size > 4 * 1024 * 1024) {
            toast(`${file.name} is over 4 MB and was skipped.`, "error");
            continue;
          }
          try {
            await api("POST", `/api/projects/${projectId}/documents`, { filename: file.name, contentBase64: await fileToBase64(file) });
          } catch (err) {
            toast(`${file.name}: ${err.message}`, "error");
          }
        }
      } else if (mode === "url") {
        status.textContent = "Fetching the page…";
        await api("POST", `/api/projects/${projectId}/documents`, { url: urlInput.value });
      } else {
        await api("POST", `/api/projects/${projectId}/documents`, { title: pasteTitle.value, text: pasteText.value });
      }
      status.textContent = "";
      await documentsTab(body, projectId, overview, [], { autoIndex: true });
    } catch (err) {
      status.textContent = "";
      fail(err);
    } finally {
      done();
    }
  } },
    h("h2", {}, "Add documents"),
    h("p", { class: "muted" }, "The chatbot answers from these. Each document is split into short passages so the right ones can be found for each question."),
    h("div", { class: "segmented", role: "group", "aria-label": "How to add" }, modeButtons),
    paneHolder,
    h("div", { class: "row" }, addButton, status),
  );

  // Indexing (embeddings) with a progress bar
  const bar = h("span");
  const progressText = h("div", { class: "small muted" });
  let indexButton = null;
  let indexCard = null;
  if (session?.voyage && pending > 0) {
    indexButton = h("button", { class: "primary", onclick: async () => {
      const done = busy(indexButton, "Indexing…");
      try {
        for (;;) {
          const r = await api("POST", `/api/projects/${projectId}/embed`);
          const pct = r.total ? Math.round(((r.total - r.remaining) / r.total) * 100) : 100;
          bar.style.width = `${pct}%`;
          progressText.textContent = `${r.total - r.remaining} of ${r.total} passages indexed`;
          if (!r.remaining || !r.embeddedNow) break;
        }
        toast("Meaning-based search is ready.");
        await documentsTab(body, projectId, overview);
      } catch (err) {
        fail(err);
        done();
      }
    } }, "Index now");
    indexCard = h("div", { class: "card" },
      h("h2", {}, "Index for meaning-based search"),
      h("p", {}, `${plural(pending, "passage")} still need indexing. Until then, those passages are found by keyword search only.`),
      h("div", { class: "progress", style: "margin-bottom:0.5rem" }, bar), progressText,
      h("div", { class: "row", style: "margin-top:0.6rem" }, indexButton));
  }

  // Document list
  const list = documents.length
    ? h("div", { class: "table-wrap" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "Document"), h("th", {}, "Type"), h("th", {}, "Passages"), h("th", {}, "Search"), h("th", {}, "Added"), h("th", {}, ""))),
        h("tbody", {}, documents.map((d) => h("tr", {},
          h("td", {}, h("button", { class: "link-button", onclick: () => viewDocument(d.id) }, d.title), d.sourceRef ? h("div", { class: "small muted" }, d.sourceRef) : null),
          h("td", {}, h("span", { class: "badge" }, d.sourceType)),
          h("td", {}, d.chunkCount, h("div", { class: "small muted" }, d.charCount < 1000 ? `${d.charCount} characters` : `${Math.round(d.charCount / 1000)}k characters`)),
          h("td", {}, d.embeddedCount === d.chunkCount ? h("span", { class: "badge ok" }, "meaning + keyword") : d.embeddedCount ? h("span", { class: "badge warn" }, `${d.embeddedCount}/${d.chunkCount} indexed`) : h("span", { class: "badge" }, "keyword only")),
          h("td", { class: "small" }, when(d.createdAt)),
          h("td", {}, h("button", { class: "danger", onclick: async () => {
            if (!(await confirmDialog(`Delete “${d.title}”? Past conversations keep their copies of the passages they used.`))) return;
            try {
              await api("DELETE", `/api/documents/${d.id}`);
              await documentsTab(body, projectId, overview);
            } catch (err) {
              fail(err);
            }
          } }, "Delete")),
        )))))
    : h("p", { class: "empty" }, "No documents yet.");

  // Try the search
  const query = h("input", { id: "search-q", placeholder: "Type a question a user might ask" });
  const results = h("div");
  const searchButton = h("button", { type: "submit" }, "Search");
  const search = h("form", { class: "card", onsubmit: async (e) => {
    e.preventDefault();
    const done = busy(searchButton, "Searching…");
    try {
      const r = await api("POST", `/api/projects/${projectId}/search`, { query: query.value, k: 5 });
      fill(results, 
        h("p", { class: "small muted" }, `Search used: ${r.mode === "meaning" ? "meaning-based" : "keyword"}. Higher scores mean a closer match.`),
        r.warning ? h("div", { class: "notice warn" }, r.warning) : null,
        r.passages.length ? r.passages.map(passageView) : h("p", { class: "muted" }, "No passages matched."),
      );
    } catch (err) {
      fail(err);
    } finally {
      done();
    }
  } },
    h("h2", {}, "Try the search"),
    h("p", { class: "muted" }, "See which passages the chatbot would be given for a question, before the bot answers. Useful for checking retrieval."),
    h("div", { class: "row" }, h("div", { style: "flex:1;min-width:200px" }, query), searchButton),
    h("div", { style: "margin-top:0.8rem" }, results));

  if (autoIndex && indexButton) queueMicrotask(() => indexButton.click());
  fill(body, ...setupNotices(), addForm, indexCard ?? "", h("div", { class: "card" }, h("h2", {}, `Documents (${documents.length})`), list), documents.length ? search : "");
}

async function viewDocument(id) {
  try {
    const { document: d, passages } = await api("GET", `/api/documents/${id}`);
    showDialog(
      h("h2", {}, d.title),
      h("p", { class: "muted small" }, `${plural(passages.length, "passage")} · ${d.charCount.toLocaleString("en-GB")} characters`),
      passages.map((p) => h("div", { class: "passage" }, h("div", { class: "head" }, h("span", { class: "small muted" }, `Passage ${p.idx + 1}`), p.embedded ? h("span", { class: "badge ok" }, "indexed") : null), p.text)),
    );
  } catch (err) {
    fail(err);
  }
}

// ---------- chatbot settings ----------

async function botTab(body, projectId) {
  const { draft, versions, defaults } = await api("GET", `/api/projects/${projectId}/bot`);
  const fields = {
    systemPrompt: h("textarea", { id: "b-prompt", rows: 10 }, draft.systemPrompt),
    model: h("select", { id: "b-model" }, session.models.map((m) => h("option", { value: m.id, selected: m.id === draft.model }, m.label))),
    effort: h("select", { id: "b-effort" }, session.efforts.map((e) => h("option", { value: e, selected: e === draft.effort }, e))),
    topK: h("input", { id: "b-topk", type: "number", min: 1, max: 20, value: draft.topK }),
    maxTokens: h("input", { id: "b-max", type: "number", min: 100, max: 8000, step: 1, value: draft.maxTokens }),
    noAnswerMessage: h("textarea", { id: "b-noanswer", rows: 3 }, draft.noAnswerMessage),
  };
  const current = () => ({
    systemPrompt: fields.systemPrompt.value,
    model: fields.model.value,
    effort: fields.effort.value,
    topK: Number(fields.topK.value),
    maxTokens: Number(fields.maxTokens.value),
    noAnswerMessage: fields.noAnswerMessage.value,
  });
  const latest = versions[0]?.settings;
  const unsaved = h("span", { class: "badge warn", hidden: true }, "Changed since the last saved version");
  const checkChanged = () => (unsaved.hidden = JSON.stringify(current()) === JSON.stringify(latest));
  Object.values(fields).forEach((f) => f.addEventListener("input", checkChanged));
  checkChanged();

  const rules = h("div", { class: "rules" }, session.groundingRules.replace("{no-answer message}", draft.noAnswerMessage));
  fields.noAnswerMessage.addEventListener("input", () => (rules.textContent = session.groundingRules.replace("{no-answer message}", fields.noAnswerMessage.value)));

  const saveDraft = h("button", { type: "button", onclick: async () => {
    const done = busy(saveDraft, "Saving…");
    try {
      await api("PUT", `/api/projects/${projectId}/bot`, { draft: current() });
      toast("Draft saved. Save it as a version to chat with it.");
    } catch (err) {
      fail(err);
    } finally {
      done();
    }
  } }, "Save draft");
  const label = h("input", { id: "b-label", placeholder: "e.g. Warmer tone", maxlength: 200 });
  const saveVersion = h("button", { class: "primary", type: "submit" }, "Save as new version");

  const form = h("form", { class: "card", onsubmit: async (e) => {
    e.preventDefault();
    const done = busy(saveVersion, "Saving…");
    try {
      const { version } = await api("POST", `/api/projects/${projectId}/bot/versions`, { draft: current(), label: label.value });
      toast(`Saved as version ${version.versionNo}.`);
      await botTab(body, projectId);
    } catch (err) {
      fail(err);
    } finally {
      done();
    }
  } },
    h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Bot settings"), h("span", { class: "spacer" }), unsaved),
    h("p", { class: "muted" }, "Conversations always record which saved version answered, so you can compare versions on the same inputs later."),
    h("div", { class: "field" }, h("label", { for: "b-prompt" }, "System instructions"), fields.systemPrompt,
      h("div", { class: "hint" }, "Role, tone, scope, persona and rules. This is also the design specification for the instruction-following eval later.")),
    h("div", { class: "field" }, h("label", {}, "Added automatically after your instructions"), rules,
      h("div", { class: "hint" }, "These rules make the bot answer from your documents. They are shown here so nothing about the bot is hidden.")),
    h("div", { class: "field" }, h("label", { for: "b-noanswer" }, "When nothing relevant is found, say"), fields.noAnswerMessage,
      h("div", { class: "hint" }, "Replies that match this message are flagged as “no answer” (used for the fallback rate later).")),
    h("div", { class: "grid-4" },
      h("div", { class: "field" }, h("label", { for: "b-model" }, "Model"), fields.model),
      h("div", { class: "field" }, h("label", { for: "b-effort" }, "Effort"), fields.effort, h("div", { class: "hint" }, "Low is fastest and cheapest.")),
      h("div", { class: "field" }, h("label", { for: "b-topk" }, "Passages per question"), fields.topK),
      h("div", { class: "field" }, h("label", { for: "b-max" }, "Maximum answer length"), fields.maxTokens, h("div", { class: "hint" }, "In tokens (about ¾ of a word each)."))),
    h("div", { class: "row" },
      h("div", { style: "flex:1;min-width:200px" }, h("label", { for: "b-label" }, "Version label (optional)"), label)),
    h("div", { class: "row", style: "margin-top:0.8rem" }, saveVersion, saveDraft,
      h("button", { type: "button", class: "link-button", onclick: () => {
        fields.systemPrompt.value = defaults.systemPrompt;
        fields.noAnswerMessage.value = defaults.noAnswerMessage;
        fields.noAnswerMessage.dispatchEvent(new Event("input"));
        checkChanged();
      } }, "Reset text to defaults")),
  );

  const versionList = h("div", { class: "card" },
    h("h2", {}, "Saved versions"),
    h("div", { class: "table-wrap" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Version"), h("th", {}, "Model"), h("th", {}, "Settings"), h("th", {}, "Saved"), h("th", {}, ""))),
      h("tbody", {}, versions.map((v) => h("tr", {},
        h("td", {}, h("strong", {}, `v${v.versionNo}`), v.label ? ` ${v.label}` : ""),
        h("td", { class: "small" }, session.models.find((m) => m.id === v.settings.model)?.label.split(" (")[0] ?? v.settings.model),
        h("td", { class: "small muted" }, `effort ${v.settings.effort} · ${v.settings.topK} passages · max ${v.settings.maxTokens} tokens`),
        h("td", { class: "small" }, when(v.createdAt)),
        h("td", {}, h("div", { class: "row" },
          h("button", { class: "link-button", onclick: () => showDialog(
            h("h2", {}, `Version ${v.versionNo}${v.label ? `: ${v.label}` : ""}`),
            h("h3", {}, "System instructions"), h("div", { class: "rules" }, v.settings.systemPrompt),
            h("h3", { style: "margin-top:1rem" }, "No-answer message"), h("div", { class: "rules" }, v.settings.noAnswerMessage),
            h("p", { class: "small muted", style: "margin-top:1rem" }, `${v.settings.model} · effort ${v.settings.effort} · ${v.settings.topK} passages · max ${v.settings.maxTokens} tokens`)) }, "View"),
          h("button", { class: "link-button", onclick: () => {
            Object.entries(v.settings).forEach(([k, val]) => { if (fields[k]) fields[k].value = val; });
            fields.noAnswerMessage.dispatchEvent(new Event("input"));
            checkChanged();
            toast(`Loaded version ${v.versionNo} into the editor.`);
            form.scrollIntoView({ behavior: "smooth" });
          } }, "Load"),
          h("a", { class: "link-button", href: `#/p/${projectId}/interactions/create/test/new/${v.id}` }, "Test chat")))))))),
  );

  fill(body, ...setupNotices(), form, versionList);
}

// ---------- test chat ----------

// "Chat": two sub-tabs, chatting with real users through a link, and testing the bot yourself.
async function testChatTab(body, projectId, extra = []) {
  const [convParam, versionParam] = extra;
  const [{ conversations }, { versions }] = await Promise.all([
    api("GET", `/api/projects/${projectId}/conversations?kind=live`),
    api("GET", `/api/projects/${projectId}/bot`),
  ]);

  if (convParam === "new") {
    const { conversation } = await api("POST", `/api/projects/${projectId}/conversations`, { botVersionId: versionParam || versions[0]?.id });
    location.replace(`#/p/${projectId}/interactions/create/test/${conversation.id}`);
    return;
  }

  const versionSelect = h("select", { id: "chat-version", "aria-label": "Bot version for a new chat" },
    versions.map((v) => h("option", { value: v.id }, `v${v.versionNo}${v.label ? ` – ${v.label}` : ""}`)));
  const list = h("div", { class: "card conv-list" },
    h("label", { for: "chat-version", class: "small" }, "New chat with"),
    versionSelect,
    h("button", { class: "primary new", style: "margin-top:0.5rem", onclick: () => (location.hash = `#/p/${projectId}/interactions/create/test/new/${versionSelect.value}`) }, "Start new chat"),
    h("hr", { style: "border:none;border-top:1px solid var(--border)" }),
    conversations.length
      ? conversations.map((c) => h("a", { class: `conv-item ${c.id === convParam ? "active" : ""}`, href: `#/p/${projectId}/interactions/create/test/${c.id}` },
          h("div", {}, c.title),
          h("div", { class: "meta" }, `v${c.versionNo ?? "?"} · ${plural(c.messageCount, "message")} · ${when(c.updatedAt)}`)))
      : h("p", { class: "muted small" }, "No conversations yet."),
  );

  const pane = h("div", { class: "card chat-pane" });
  fill(body, ...setupNotices(), h("div", { class: "chat-layout" }, list, pane));

  const selected = convParam || conversations[0]?.id;
  if (!selected) {
    pane.append(h("div", { class: "empty" }, h("p", {}, "Start a chat to test your bot."), h("p", { class: "small" }, "You type as the user and the bot answers live. Conversations are saved as “hand-written” interactions for analysis later.")));
    return;
  }
  if (!convParam) {
    location.replace(`#/p/${projectId}/interactions/create/test/${selected}`);
    return;
  }
  await conversationPane(pane, projectId, selected);
}

async function conversationPane(pane, projectId, conversationId) {
  const { conversation, settings, messages } = await api("GET", `/api/conversations/${conversationId}`);
  const log = h("div", { class: "chat-log", "aria-live": "polite" }, messages.map(messageView));
  const typing = h("div", { class: "typing", hidden: true }, "The bot is answering…");
  const input = h("textarea", { id: "chat-text", placeholder: "Type as the user…", "aria-label": "Message", rows: 1 });
  const send = h("button", { class: "primary", type: "submit" }, "Send");
  const title = h("strong", {}, conversation.title);

  const submit = async () => {
    const text = input.value.trim();
    if (!text) return;
    const done = busy(send, "Sending…");
    input.disabled = true;
    pane.querySelector(".chat-empty")?.remove();
    log.append(h("div", { class: "msg user pending" }, h("div", { class: "bubble" }, text)));
    typing.hidden = false;
    log.scrollTop = log.scrollHeight;
    try {
      const { messages: added } = await api("POST", `/api/conversations/${conversationId}/messages`, { text });
      log.querySelector(".msg.pending")?.remove();
      added.forEach((m) => log.append(messageView(m)));
      input.value = "";
    } catch (err) {
      log.querySelector(".msg.pending")?.remove();
      fail(err);
    } finally {
      typing.hidden = true;
      input.disabled = false;
      done();
      input.focus();
      log.scrollTop = log.scrollHeight;
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  });

  fill(pane, 
    h("div", { class: "chat-head row" },
      title,
      h("span", { class: "badge accent" }, conversation.source),
      h("span", { class: "small muted" }, settings ? `v${conversation.versionNo} · ${settings.model} · effort ${settings.effort}` : "bot version deleted"),
      h("span", { class: "spacer" }),
      h("button", { class: "link-button", onclick: async () => {
        const name = prompt("New title for this conversation:", conversation.title);
        if (!name) return;
        try {
          await api("PATCH", `/api/conversations/${conversationId}`, { title: name });
          route();
        } catch (err) {
          fail(err);
        }
      } }, "Rename"),
      h("button", { class: "link-button danger", onclick: async () => {
        if (!(await confirmDialog("Delete this conversation?"))) return;
        try {
          await api("DELETE", `/api/conversations/${conversationId}`);
          location.hash = `#/p/${projectId}/interactions/create/test`;
        } catch (err) {
          fail(err);
        }
      } }, "Delete")),
    messages.length ? "" : h("div", { class: "empty chat-empty" }, "Say something to start."),
    log,
    typing,
    h("form", { class: "chat-input", onsubmit: (e) => { e.preventDefault(); submit(); } }, input, send),
  );
  log.scrollTop = log.scrollHeight;
  input.focus();
}

// ---------- routing ----------

async function route() {
  try {
    if (!session) {
      session = await api("GET", "/api/session");
      state.session = session;
      logoutButton.hidden = false;
    }
    const parts = location.hash.split("?")[0].replace(/^#\/?/, "").split("/").filter(Boolean);
    if (parts[0] === "p" && parts[1]) await projectPage(parts[1], parts[2] || "overview", parts.slice(3));
    else await projectsPage();
    app.focus({ preventScroll: true });
  } catch (err) {
    if (err?.status === 404) {
      toast(err.message, "error");
      location.hash = "#/";
      return;
    }
    if (err?.status === 503 || err?.status === 500) {
      render(h("div", { class: "card" }, h("h1", {}, "The workbench is not ready"), h("p", {}, err.message), h("p", { class: "muted" }, "See DEPLOY.md for the setup steps.")));
      return;
    }
    fail(err);
  }
}

window.addEventListener("hashchange", route);
route();

// ---------- sharing the chat with real users ----------

async function realChatTab(body, projectId) {
  const [{ share, conversationsLast24h }, { versions }, { conversations }] = await Promise.all([
    api("GET", `/api/projects/${projectId}/share`),
    api("GET", `/api/projects/${projectId}/bot`),
    api("GET", `/api/projects/${projectId}/conversations?kind=real`),
  ]);
  const reload = () => realChatTab(body, projectId).catch(fail);
  const s = share;
  const link = `${location.origin}/c/${s.token}`;
  const version = versions.find((v) => v.id === s.botVersionId) ?? versions[0];

  // The link, ready to share.
  const linkInput = h("input", { id: "sh-link", value: link, readonly: true, "aria-label": "Link for participants", onclick: (e) => e.target.select() });
  const linkCard = h("div", { class: `card link-card ${s.enabled ? "live" : "off"}` },
    h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Link for participants"), h("span", { class: "spacer" }),
      s.enabled ? h("span", { class: "badge ok" }, "switched on") : h("span", { class: "badge warn" }, "switched off")),
    h("p", { class: "muted" }, s.enabled
      ? "Send this link to participants, for example by email or in a survey. They do not need the passphrase and only see the chat."
      : "This is your link, but it is switched off: participants who open it see “not available”. Switch it on under Settings below when you are ready."),
    h("div", { class: "share-link big" },
      linkInput,
      h("button", { type: "button", class: "primary", onclick: async () => {
        try {
          await navigator.clipboard.writeText(link);
          toast("Link copied.");
        } catch {
          linkInput.select();
          toast("Select the link and copy it.");
        }
      } }, "Copy link"),
      h("a", { class: "button", href: link, target: "_blank", rel: "noopener" }, "Open as a participant")),
    h("p", { class: "small muted", style: "margin:0.6rem 0 0" },
      `Participants talk to ${s.botVersionId && version ? `bot version v${version.versionNo}${version.label ? ` (${version.label})` : ""}` : `the newest bot version${version ? ` (now v${version.versionNo})` : ""}`}. `,
      h("button", { type: "button", class: "link-button small", onclick: async () => {
        if (!(await confirmDialog("Make a new link? The current link stops working straight away, so anyone you sent it to can no longer use it.", "New link"))) return;
        try {
          await api("POST", `/api/projects/${projectId}/share/new-link`);
          toast("New link made.");
          reload();
        } catch (err) {
          fail(err);
        }
      } }, "Make a new link")));

  // Recent chats with real users.
  const recent = h("div", { class: "card" },
    h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Chats with real users"), h("span", { class: "spacer" }),
      h("a", { href: `#/p/${projectId}/interactions?kind=real` }, "See all under Interactions")),
    h("p", { class: "muted" }, `${plural(conversations.length, "chat")} so far, ${conversationsLast24h} in the last 24 hours (limit ${s.dailyLimit}).`),
    conversations.length
      ? h("div", { class: "table-wrap" }, h("table", {},
          h("thead", {}, h("tr", {}, h("th", {}, "Participant"), h("th", {}, "Bot"), h("th", {}, "Messages"), h("th", {}, "Ended"), h("th", {}, "Rating"), h("th", {}, "Started"))),
          h("tbody", {}, conversations.slice(0, 8).map((c) => h("tr", { class: "clickable", onclick: () => (location.hash = `#/p/${projectId}/interactions/${c.id}`) },
            h("td", {}, h("a", { href: `#/p/${projectId}/interactions/${c.id}`, onclick: (e) => e.stopPropagation() }, c.title)),
            h("td", { class: "small" }, c.versionNo ? `v${c.versionNo}` : ""),
            h("td", { class: "small" }, c.messageCount),
            h("td", { class: "small" }, c.meta?.endedAt ? (c.meta.outcome === "asked_for_human" ? "asked for a person" : "ended by participant") : "not ended"),
            h("td", { class: "small" }, c.meta?.rating ? `${c.meta.rating.score}/5` : ""),
            h("td", { class: "small" }, when(c.createdAt)))))))
      : h("p", { class: "small muted" }, "No chats yet. They appear here as soon as participants use the link."));

  const settings = h("div");
  fill(body, ...setupNotices(),
    h("div", { class: "row export-bar" }, h("span", { class: "spacer" }), exportMenu([
      ["Real-user conversations (Excel)", `/api/projects/${projectId}/export?kind=real`, "All the data for chats with real users"],
      ["Real-user conversations (NVivo package)", `/api/projects/${projectId}/export/nvivo?kind=real`],
      ["Chat settings and runs (Excel)", `/api/projects/${projectId}/export/setup?part=chat`],
    ])),
    linkCard, settings, recent);
  shareSettings(settings, projectId, versions, s, reload);
}

function shareSettings(holder, projectId, versions, s, reload) {
  const f = {
    enabled: h("input", { type: "checkbox", id: "sh-enabled", checked: s.enabled, style: "width:auto" }),
    version: h("select", { id: "sh-version" }, h("option", { value: "" }, "Always the newest version"), versions.map((v) => h("option", { value: v.id, selected: v.id === s.botVersionId }, `v${v.versionNo}${v.label ? ` – ${v.label}` : ""}`))),
    title: h("input", { id: "sh-title", value: s.title, maxlength: 120 }),
    welcome: h("textarea", { id: "sh-welcome", rows: 4 }, s.welcome),
    requireConsent: h("input", { type: "checkbox", id: "sh-consent", checked: s.requireConsent, style: "width:auto" }),
    consentText: h("textarea", { id: "sh-consent-text", rows: 2 }, s.consentText),
    askRating: h("input", { type: "checkbox", id: "sh-rating", checked: s.askRating, style: "width:auto" }),
    offerHuman: h("input", { type: "checkbox", id: "sh-human", checked: s.offerHuman, style: "width:auto" }),
    humanMessage: h("textarea", { id: "sh-human-msg", rows: 2 }, s.humanMessage),
    dailyLimit: h("input", { id: "sh-daily", type: "number", min: 1, max: 1000, value: s.dailyLimit }),
    maxMessages: h("input", { id: "sh-max", type: "number", min: 1, max: 100, value: s.maxMessages }),
    questionnaire: h("select", { id: "sh-questionnaire" }, h("option", { value: "" }, "No questionnaire")),
  };
  // The questionnaire after the chat: one of the project's saved questionnaires.
  api("GET", `/api/projects/${projectId}/questionnaires`).then(({ questionnaires }) => {
    fill(f.questionnaire, h("option", { value: "" }, questionnaires.length ? "No questionnaire" : "No questionnaire (none created yet)"),
      questionnaires.map((q) => h("option", { value: q.id, selected: q.id === s.questionnaireId, disabled: !q.questions.length }, `${q.title} (${q.questions.length} question${q.questions.length === 1 ? "" : "s"})`)));
  }).catch(() => {});
  const save = h("button", { class: "primary", type: "submit" }, "Save settings");
  const check = (input, label, hint) => h("div", { class: "field" }, h("label", { class: "check", for: input.id }, input, ` ${label}`), hint ? h("div", { class: "hint" }, hint) : null);
  fill(holder, h("div", { class: "card share-card" },
    h("h2", {}, "Settings"),
    h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const done = busy(save, "Saving…");
      try {
        await api("PUT", `/api/projects/${projectId}/share`, { share: {
          enabled: f.enabled.checked, botVersionId: f.version.value || null, title: f.title.value, welcome: f.welcome.value,
          requireConsent: f.requireConsent.checked, consentText: f.consentText.value, askRating: f.askRating.checked,
          offerHuman: f.offerHuman.checked, humanMessage: f.humanMessage.value,
          dailyLimit: Number(f.dailyLimit.value), maxMessages: Number(f.maxMessages.value),
          questionnaireId: f.questionnaire.value || null,
        } });
        toast("Saved.");
        reload();
      } catch (err) {
        fail(err);
        done();
      }
    } },
      h("p", { class: "muted" }, "What participants see and can do. Their conversations are saved under Interactions as “real user”, with the bot version, their consent, how the chat ended and their satisfaction rating. No names or contact details are asked for."),
      check(f.enabled, "Link is switched on", "Switch it off at any time; the link then shows “not available”."),
      h("div", { class: "grid-2" },
        h("div", { class: "field" }, h("label", { for: "sh-version" }, "Bot version participants talk to"), f.version),
        h("div", { class: "field" }, h("label", { for: "sh-title" }, "Title shown to participants"), f.title)),
      h("div", { class: "field" }, h("label", { for: "sh-welcome" }, "Information shown before the chat"), f.welcome,
        h("div", { class: "hint" }, "For example what the study is about, how data is used, and who to contact. Check it against your ethics approval.")),
      check(f.requireConsent, "Ask participants to agree before they start"),
      h("div", { class: "field" }, h("label", { for: "sh-consent-text" }, "Consent statement"), f.consentText),
      check(f.askRating, "Ask for a satisfaction rating (1–5) at the end"),
      h("div", { class: "field" }, h("label", { for: "sh-questionnaire" }, "Questionnaire after the chat"), f.questionnaire,
        h("div", { class: "hint" }, "Shown after the rating; choose “No questionnaire” to end with the rating. Create and edit questionnaires under ", h("a", { href: `#/p/${projectId}/setup/questionnaires` }, "Questionnaires"), ".")),
      check(f.offerHuman, "Show a “Talk to a person” button", "Pressing it ends the chat and records an escalation."),
      h("div", { class: "field" }, h("label", { for: "sh-human-msg" }, "Message shown after “Talk to a person”"), f.humanMessage),
      h("div", { class: "grid-2" },
        h("div", { class: "field" }, h("label", { for: "sh-daily" }, "Most chats per 24 hours"), f.dailyLimit, h("div", { class: "hint" }, "Protects your API credit if the link spreads.")),
        h("div", { class: "field" }, h("label", { for: "sh-max" }, "Most messages per chat"), f.maxMessages)),
      save)));
}
