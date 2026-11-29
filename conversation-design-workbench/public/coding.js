// Stage 3 pages: the codebook, coding by hand, AI coding and agreement.

import { state, h, api, toast, fail, plural, fill, busy, confirmDialog, messageView, exportMenu } from "./ui.js";

const PARTS = [["codebook", "Codebook"], ["hand", "Code by hand"], ["ai", "AI coding"]];
// Agreement is shown under Results, with the other results of coding.
export const RESULTS_PARTS = [["measures", "Measures"], ["codes", "Coded results"], ["agreement", "Agreement"], ["find", "Find & read"]];
const UNIT_SHORT = { user: "user messages", bot: "bot replies", pair: "bot replies (with the user message)", conversation: "whole conversations" };
// What was coded, counted in words: "3 user messages", "1 bot reply", "2 conversations".
const UNIT_WORDS = { user: ["user message", "user messages"], bot: ["bot reply", "bot replies"], pair: ["bot reply", "bot replies"], conversation: ["conversation", "conversations"] };
export function countUnits(unit, n) {
  const [one, many] = UNIT_WORDS[unit] ?? ["item", "items"];
  return `${n} ${n === 1 ? one : many}`;
}
const TYPE_FILTER = [["", "All types"], ["real", "Real users"], ["simulated", "Simulated"], ["single_question", "Test questions"], ["live", "Test chats"], ["written", "Written"], ["imported", "Imported"]];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The units a set (or a library entry) codes, e.g. "bot replies + whole conversations".
function unitsLabel(s) {
  const levels = s.levels ?? [...new Set([s.appliesTo, ...(s.codes ?? []).map((c) => c.unit ?? s.appliesTo)])];
  return levels.map((l) => UNIT_SHORT[l]).join(" + ");
}

// The chosen codes travel with you between Code by hand and AI coding, and the chosen
// level (for sets with codes on more than one unit) between all four pages.
function subtabs(projectId, current, setId, set = null) {
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  const codes = q.get("codes");
  const level = set?.levels?.length > 1 ? set.appliesTo : null;
  const suffix = (key) => {
    if (!setId || key === "codebook") return "";
    const p = new URLSearchParams();
    if (codes && (key === "hand" || key === "ai")) p.set("codes", codes);
    if (level) p.set("level", level);
    return [...p].length ? `?${p}` : "";
  };
  const nav = current === "agreement"
    ? h("nav", { class: "subtabs", "aria-label": "Results sections" },
        RESULTS_PARTS.map(([key, label]) => h("a", { href: key === "agreement" ? `#/p/${projectId}/results/agreement/${setId}${level ? `?level=${level}` : ""}` : `#/p/${projectId}/results/${key}${key === "codes" && setId ? `?set=${setId}` : ""}`, class: key === current ? "active" : "", "aria-current": key === current ? "page" : null }, label)))
    : h("nav", { class: "subtabs", "aria-label": "Coding sections" },
        PARTS.map(([key, label]) => h("a", { href: `#/p/${projectId}/coding/${key}${setId && key !== "codebook" ? `/${setId}` : ""}${suffix(key)}`, class: key === current ? "active" : "", "aria-current": key === current ? "page" : null }, label)));
  if (!level) return nav;
  const levelSwitch = h("nav", { class: "level-switch", "aria-label": "What to code" },
    h("span", { class: "small muted" }, "This set codes:"),
    set.levels.map((l) => h("a", { href: `#/p/${projectId}/${current === "agreement" ? "results" : "coding"}/${current}/${setId}?level=${l}`, class: l === level ? "active" : "", "aria-current": l === level ? "true" : null },
      `${UNIT_SHORT[l][0].toUpperCase()}${UNIT_SHORT[l].slice(1)} (${plural(set.allCodes.filter((c) => (c.unit ?? set.mainUnit) === l).length, "code")})`)));
  return h("div", {}, nav, levelSwitch);
}

// One level of a set: the set as if it applied to that unit, with only that unit's codes.
function atLevel(set, level) {
  const lv = set.levels?.includes(level) ? level : set.appliesTo;
  return { ...set, appliesTo: lv, mainUnit: set.appliesTo, allCodes: set.codes, codes: set.codes.filter((c) => (c.unit ?? set.appliesTo) === lv) };
}

function query() {
  return new URLSearchParams(location.hash.split("?")[1] || "");
}

function go(projectId, part, setId, params) {
  const qs = params && [...params].some(([, v]) => v) ? `?${new URLSearchParams([...params].filter(([, v]) => v))}` : "";
  location.hash = `#/p/${projectId}/${part === "agreement" ? "results" : "coding"}/${part}${setId ? `/${setId}` : ""}${qs}`;
}

// ---------- category hierarchies ----------

function ancestors(options, value) {
  const out = [];
  let o = options.find((x) => x.value === value);
  while (o?.parent && out.length < 10) {
    out.push(o.parent);
    o = options.find((x) => x.value === o.parent);
  }
  return out;
}

function depthOf(options, value) {
  return ancestors(options, value).length;
}

const hasHierarchy = (code) => Boolean(code.options?.some((o) => o.parent));

// "Direct › 1 Mood derivable" for subordinate categories.
function optionPath(code, value) {
  const label = (v) => code.options.find((o) => o.value === v)?.label ?? v;
  return [...ancestors(code.options, value).reverse(), value].map(label).join(" › ");
}

export function formatValue(code, value) {
  if (value === undefined || value === null) return "–";
  if (code.type === "yes_no") return value ? "Yes" : "No";
  if (code.type === "category") return optionPath(code, value);
  if (code.type === "multi") return value.length ? value.map((v) => optionPath(code, v)).join("; ") : "(none)";
  return String(value);
}

// Wraps the first occurrence of a quote in an element's text in <mark class="hl">, across
// formatting (bold, list items). Quotes are matched ignoring differences in white space.
export function markText(root, quote, label = "") {
  const want = String(quote).replace(/\s+/g, " ").trim().toLowerCase();
  if (!want) return false;
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
  // The text with white space collapsed, and where each character came from.
  let flat = "";
  const from = [];
  let space = false;
  nodes.forEach((n, ni) => {
    for (let i = 0; i < n.data.length; i++) {
      const ch = n.data[i];
      if (/\s/.test(ch)) {
        if (space || !flat) continue;
        space = true;
        flat += " ";
      } else {
        space = false;
        flat += ch.toLowerCase();
      }
      from.push([ni, i]);
    }
  });
  const at = flat.indexOf(want);
  if (at < 0) return false;
  const [startNode, startOff] = from[at];
  const [endNode, endOff] = from[at + want.length - 1];
  for (let ni = endNode; ni >= startNode; ni--) {
    const n = nodes[ni];
    const s = ni === startNode ? startOff : 0;
    const e = ni === endNode ? endOff + 1 : n.data.length;
    if (e <= s) continue;
    const range = document.createRange();
    range.setStart(n, s);
    range.setEnd(n, e);
    const mark = document.createElement("mark");
    mark.className = "hl";
    if (label) mark.title = label;
    range.surroundContents(mark);
  }
  return true;
}

// codes: all codes of the set, so a condition on a superior category is met by its subordinates.
function conditionMet(code, values, codes = []) {
  if (!code.condition) return true;
  const parent = values[code.condition.codeKey];
  if (parent === undefined || parent === null) return false;
  const parentCode = codes.find((c) => c.key === code.condition.codeKey);
  const have = (Array.isArray(parent) ? parent.map(String) : [String(parent)])
    .flatMap((v) => (parentCode?.options ? [v, ...ancestors(parentCode.options, v)] : [v]));
  return code.condition.values.some((v) => have.includes(v));
}

// ---------- choosing which codes to use ----------

function selectedKeys(set, params) {
  const raw = (params.get("codes") || "").split(",").filter(Boolean);
  const valid = raw.filter((k) => set.codes.some((c) => c.key === k));
  return valid.length ? valid : null;
}

// The chosen codes plus the codes their conditions depend on, in codebook order.
function scoped(set, keys) {
  if (!keys) return set.codes;
  const want = new Set(keys);
  for (let grew = true; grew;) {
    grew = false;
    for (const c of set.codes) {
      if (want.has(c.key) && c.condition && !want.has(c.condition.codeKey)) {
        want.add(c.condition.codeKey);
        grew = true;
      }
    }
  }
  return set.codes.filter((c) => want.has(c.key));
}

function codePicker(set, keys, onChange) {
  const chosen = new Set(keys ?? set.codes.map((c) => c.key));
  const needed = new Set(scoped(set, [...chosen]).map((c) => c.key));
  const boxes = set.codes.map((c) => {
    const autoAdded = !chosen.has(c.key) && needed.has(c.key);
    return h("label", { class: "check code-pick", title: c.definition || "" },
      h("input", { type: "checkbox", value: c.key, checked: chosen.has(c.key), style: "width:auto" }),
      ` ${c.name}`, autoAdded ? h("span", { class: "small muted" }, " (included: another code depends on it)") : null);
  });
  const apply = () => {
    const picked = boxes.map((b) => b.querySelector("input")).filter((i) => i.checked).map((i) => i.value);
    onChange(picked.length === set.codes.length || !picked.length ? null : picked);
  };
  boxes.forEach((b) => b.querySelector("input").addEventListener("change", apply));
  const summary = keys ? `${keys.length} of ${set.codes.length} codes` : `all ${set.codes.length} codes`;
  return h("details", { class: "code-picker", open: Boolean(keys) || undefined },
    h("summary", {}, h("strong", {}, "Codes to use: "), summary),
    h("p", { class: "hint" }, "Choose which codes to work on. Your other codes on the same messages are kept. Codes that another chosen code depends on are included automatically."),
    h("div", { class: "row", style: "margin-bottom:0.4rem" },
      h("button", { type: "button", class: "link-button small", onclick: () => onChange(null) }, "All codes"),
      h("button", { type: "button", class: "link-button small", onclick: () => { boxes.forEach((b) => (b.querySelector("input").checked = false)); } }, "Clear")),
    h("div", { class: "code-pick-list" }, boxes));
}

// A code's categories as a nested list (superior categories with their subordinate ones).
function categoryTree(code) {
  const branch = (parent) => {
    const kids = code.options.filter((o) => (o.parent ?? "") === parent);
    return kids.length ? h("ul", { class: "cat-tree" }, kids.map((o) => h("li", {}, h("span", { class: kids.length && code.options.some((x) => x.parent === o.value) ? "superior" : "" }, o.label), branch(o.value)))) : null;
  };
  return branch("");
}

function withCodes(params, keys) {
  const next = new URLSearchParams(params);
  if (keys) next.set("codes", keys.join(","));
  else next.delete("codes");
  next.delete("unit");
  next.delete("offset");
  return next;
}

function setPicker(sets, current, onChange) {
  return h("div", { class: "field set-picker" }, h("label", { for: "set-pick" }, "Code set"),
    h("select", { id: "set-pick", onchange: (e) => onChange(e.target.value) },
      sets.map((s) => h("option", { value: s.id, selected: s.id === current }, `${s.name} (${unitsLabel(s)})`))));
}

// Agreement under Results (its own page per code set, as in Coding).
export async function agreementTab(body, projectId, setId) {
  const { sets } = await api("GET", `/api/projects/${projectId}/code-sets`);
  if (!sets.length) {
    fill(body, subtabs(projectId, "agreement"), noCodingYet(projectId));
    return;
  }
  const found = sets.find((s) => s.id === setId);
  if (!found) {
    location.replace(`#/p/${projectId}/results/agreement/${sets[0].id}`);
    return;
  }
  return agreementPage(body, projectId, sets, atLevel(found, query().get("level")));
}

export function noCodingYet(projectId) {
  return h("div", { class: "card empty" },
    h("p", {}, "Nothing has been coded in this project yet, so there are no results to show."),
    h("p", { class: "small muted" }, "Create a code set and code interactions under Coding (by hand, by AI, or both); the results appear here."),
    h("a", { class: "button", href: `#/p/${projectId}/coding/codebook` }, "Go to Coding"));
}

export async function codingTab(body, projectId, _overview, extra = []) {
  // The results of coding moved to Results.
  if (extra[0] === "agreement") {
    location.replace(`#/p/${projectId}/results/agreement${extra[1] ? `/${extra[1]}` : ""}`);
    return;
  }
  if (extra[0] === "applied") {
    location.replace(`#/p/${projectId}/results/codes${extra[1] ? `?set=${extra[1]}` : ""}`);
    return;
  }
  const part = PARTS.find(([k]) => k === extra[0])?.[0];
  if (!part) {
    location.replace(`#/p/${projectId}/coding/codebook`);
    return;
  }
  const { sets } = await api("GET", `/api/projects/${projectId}/code-sets`);
  const setId = extra[1];
  if (part === "codebook") return codebookPage(body, projectId, sets, setId);
  if (!sets.length) {
    fill(body, subtabs(projectId, part), h("div", { class: "card empty" }, h("p", {}, "There are no code sets yet."), h("a", { class: "button primary", href: `#/p/${projectId}/coding/codebook` }, "Set up the codebook")));
    return;
  }
  const found = sets.find((s) => s.id === setId);
  const set = found && atLevel(found, query().get("level"));
  if (!set) {
    location.replace(`#/p/${projectId}/coding/${part}/${sets[0].id}${location.hash.includes("?") ? `?${location.hash.split("?")[1]}` : ""}`);
    return;
  }
  if (part === "hand") return handPage(body, projectId, sets, set);
  return aiPage(body, projectId, sets, set);
}

// ---------- codebook ----------

// Saves a copy of a set to the library (or updates its copy), for use in any project.
async function saveToLibrary(set, after) {
  const again = Boolean(set.inLibrary);
  const ok = await confirmDialog(again
    ? `Update the library copy of “${set.name}” with its codes as they are now? Projects that already added it keep their own copy.`
    : `Save “${set.name}” to the library? Every project can then add a copy of its codes (not the coding). Your notes on codes come along.`, again ? "Update" : "Save to library");
  if (!ok) return;
  try {
    const r = await api("POST", `/api/code-sets/${set.id}/promote`);
    toast(r.updated ? "Library copy updated." : "Saved to the library. Other projects can now add it.");
    after();
  } catch (err) {
    fail(err);
  }
}

async function codebookPage(body, projectId, sets, setId) {
  if (setId) return setEditor(body, projectId, setId);
  const { presets } = await api("GET", `/api/projects/${projectId}/code-library`);
  const reload = () => codingTab(body, projectId, null, ["codebook"]).catch(fail);

  const setCards = sets.map((s) => h("div", { class: "card set-card" },
    h("div", { class: "row" }, h("a", { class: "set-title", href: `#/p/${projectId}/coding/codebook/${s.id}` }, s.name), h("span", { class: "spacer" }),
      s.inLibrary ? h("span", { class: "badge", title: "A copy is in the library for other projects." }, "in library") : null,
      h("span", { class: `badge unit-${s.appliesTo}` }, unitsLabel(s))),
    h("p", { class: "small muted" }, `${plural(s.codes.length, "code")} · you have coded ${countUnits(s.levels?.length > 1 ? "" : s.appliesTo, s.humanUnits)}${s.examples ? ` (${s.examples} as examples)` : ""} · the AI has coded ${countUnits(s.levels?.length > 1 ? "" : s.appliesTo, s.aiUnits)}`),
    h("div", { class: "row" },
      h("a", { class: "button", href: `#/p/${projectId}/coding/codebook/${s.id}` }, "Edit codes"),
      h("a", { class: "button", href: `#/p/${projectId}/coding/hand/${s.id}` }, "Code by hand"),
      h("a", { class: "button", href: `#/p/${projectId}/coding/ai/${s.id}` }, "AI coding"),
      h("a", { class: "button", href: `#/p/${projectId}/results/codes?set=${s.id}` }, "Results"),
      h("a", { class: "button", href: `#/p/${projectId}/results/agreement/${s.id}` }, "Agreement"),
      h("span", { class: "spacer" }),
      h("button", { class: "link-button", onclick: () => saveToLibrary(s, reload) }, s.inLibrary ? "Update in library" : "Save to library"),
      exportMenu([
        ["Workbench file (.json)", `/api/code-sets/${s.id}/export?format=workbench`, "To import into another project"],
        ["REFI-QDA codebook (.qdc)", `/api/code-sets/${s.id}/export?format=qdc`, "For NVivo, ATLAS.ti, MAXQDA"],
        ["Spreadsheet (.xlsx)", `/api/code-sets/${s.id}/export?format=xlsx`, "A readable codebook"],
      ]),
      h("button", { class: "link-button", onclick: async () => { try { await api("POST", `/api/code-sets/${s.id}/duplicate`); reload(); } catch (err) { fail(err); } } }, "Duplicate"),
      h("button", { class: "link-button danger", onclick: async () => {
        if (!(await confirmDialog(`Delete “${s.name}” with its codes and all coding done with it (yours and the AI's)? This cannot be undone.`))) return;
        try {
          await api("DELETE", `/api/code-sets/${s.id}`);
          reload();
        } catch (err) {
          fail(err);
        }
      } }, "Delete"))));

  const libCard = (p) => {
    const add = h("button", { class: "primary", onclick: async () => {
      const done = busy(add, "Adding…");
      try {
        const { set } = await api("POST", `/api/projects/${projectId}/code-library`, { preset: p.id });
        toast(`Added “${set.name}”.`);
        location.hash = `#/p/${projectId}/coding/codebook/${set.id}`;
      } catch (err) {
        fail(err);
        done();
      }
    } }, sets.some((s) => s.name === p.name) ? "Add another copy" : "Add to this project");
    return h("div", { class: "card set-card" },
      h("div", { class: "row" }, h("strong", {}, p.name), h("span", { class: "spacer" }), h("span", { class: `badge unit-${p.appliesTo}` }, unitsLabel(p))),
      p.description ? h("p", { class: "small" }, p.description) : null,
      p.source ? h("p", { class: "small muted" }, h("em", {}, p.source)) : null,
      p.mine ? h("p", { class: "small muted" }, `Saved from “${p.fromProject}”, ${new Date(p.savedAt).toLocaleDateString()}${p.fromSetId && sets.some((s) => s.id === p.fromSetId) ? " (this project)" : ""}`) : null,
      h("details", { class: "small" }, h("summary", {}, `${plural(p.codeCount, "code")}`), h("ul", { class: "lib-codes" }, (p.codes ?? p.codeNames.map((name) => ({ name }))).map((c) => h("li", {}, c.name,
        c.options?.length ? h("details", {}, h("summary", {}, hasHierarchy(c) ? "Show the hierarchy" : "Show the categories"), categoryTree(c)) : null)))),
      h("div", { class: "row" }, add, h("span", { class: "spacer" }),
        p.mine ? h("button", { class: "link-button danger", onclick: async () => {
          if (!(await confirmDialog(`Remove “${p.name}” from the library? Projects that already added it keep their copy, and so does the project it came from.`, "Remove"))) return;
          try {
            await api("DELETE", `/api/code-library/${p.libraryId}`);
            toast("Removed from the library.");
            reload();
          } catch (err) {
            fail(err);
          }
        } }, "Remove from library") : null));
  };
  const readyMade = presets.filter((p) => !p.mine).map(libCard);
  const mine = presets.filter((p) => p.mine).map(libCard);

  const name = h("input", { id: "ns-name", placeholder: "e.g. Emotion in user messages", maxlength: 200 });
  const applies = h("select", { id: "ns-applies" }, Object.entries(UNIT_SHORT).map(([k, l]) => h("option", { value: k }, l[0].toUpperCase() + l.slice(1))));
  const create = h("button", { type: "submit" }, "Create empty code set");
  const newForm = h("form", { class: "add-form", onsubmit: async (e) => {
    e.preventDefault();
    const done = busy(create, "Creating…");
    try {
      const { set } = await api("POST", `/api/projects/${projectId}/code-sets`, { name: name.value, appliesTo: applies.value });
      location.hash = `#/p/${projectId}/coding/codebook/${set.id}`;
    } catch (err) {
      fail(err);
      done();
    }
  } },
    h("p", { class: "muted" }, "Start an empty code set and add your own codes."),
    h("div", { class: "grid-2" }, h("div", { class: "field" }, h("label", { for: "ns-name" }, "Name"), name), h("div", { class: "field" }, h("label", { for: "ns-applies" }, "Codes apply to"), applies)),
    create);

  // Import a code set file exported from the Workbench (e.g. shared by a colleague).
  const fileInput = h("input", { type: "file", id: "cs-import", accept: ".json,application/json", style: "width:auto" });
  const importBtn = h("button", { type: "button", onclick: async () => {
    const file = fileInput.files?.[0];
    if (!file) return toast("Choose a code set file first.", "error");
    const done = busy(importBtn, "Importing…");
    try {
      const parsed = JSON.parse(await file.text());
      const r = await api("POST", `/api/projects/${projectId}/code-sets/import`, { file: parsed });
      toast(`Imported “${r.name}” with ${plural(r.codes, "code")}.`);
      location.hash = `#/p/${projectId}/coding/codebook/${r.setId}`;
    } catch (err) {
      fail(err instanceof SyntaxError ? new Error("That file could not be read. Choose a .json code set file exported from the Workbench.") : err);
      done();
    }
  } }, "Import");
  const importCard = h("div", { class: "add-form" },
    h("p", { class: "muted" }, "A code set file exported from the Workbench (.json; Exports → Code sets → Workbench file), for example one a colleague shared with you. It is added to this project as a new code set, without any coding."),
    h("div", { class: "row" }, h("label", { class: "visually-hidden", for: "cs-import" }, "Code set file"), fileInput, importBtn));
  // One "Add a code set" panel with the four ways: the ready-made library, your own
  // library, a file, or an empty set. The choice is kept in the address (?add=…).
  const ADD_WAYS = [["library", "From the library"], ["mine", `From your library (${mine.length})`], ["file", "From a file"], ["empty", "Start empty"]];
  const addParam = query().get("add");
  const addWay = ADD_WAYS.some(([k]) => k === addParam) ? addParam : sets.length ? null : "library";
  const setAdd = (way) => {
    const p = query();
    if (way) p.set("add", way);
    else p.delete("add");
    location.hash = `#/p/${projectId}/coding/codebook${[...p].length ? `?${p}` : ""}`;
  };
  const addContent = {
    library: [h("p", { class: "muted" }, "Ready-made code sets. Adding one copies it into this project, where you can change anything."), h("div", { class: "persona-grid" }, readyMade)],
    mine: [h("p", { class: "muted" }, "Code sets you saved to your library from any project (“Save to library” on a code set)."),
      mine.length ? h("div", { class: "persona-grid" }, mine) : h("p", { class: "muted small" }, "None yet. Use “Save to library” on one of your code sets to make it available to all your projects.")],
    file: [importCard],
    empty: [newForm],
  };
  const addPanel = addWay
    ? h("section", { class: "card add-panel", "aria-label": "Add a code set" },
      h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Add a code set"), h("span", { class: "spacer" }),
        sets.length ? h("button", { class: "link-button", onclick: () => setAdd(null) }, "Close") : null),
      h("nav", { class: "subtabs add-ways", "aria-label": "Ways to add a code set" },
        ADD_WAYS.map(([k, l]) => h("a", { href: "#", class: k === addWay ? "active" : "", "aria-current": k === addWay ? "page" : null, onclick: (e) => { e.preventDefault(); setAdd(k); } }, l))),
      addContent[addWay])
    : null;
  fill(body, subtabs(projectId, "codebook"),
    h("div", { class: "row", style: "margin-bottom:0.6rem" },
      h("h2", { class: "section-title", style: "margin:0" }, `Code sets in this project (${sets.length})`), h("span", { class: "spacer" }),
      addWay ? null : h("button", { class: "primary", onclick: () => setAdd("library") }, "+ Add a code set")),
    addPanel,
    sets.length ? h("div", { class: "set-list" }, setCards) : null);
}

function codeSummary(code, codes) {
  const parts = [state.codeTypes?.[code.type] ?? code.type];
  if (code.options) {
    const superiors = code.options.filter((o) => code.options.some((x) => x.parent === o.value)).length;
    const subs = code.options.filter((o) => o.parent).length;
    const others = code.options.length - superiors - subs;
    parts.push(hasHierarchy(code)
      ? `${subs} categories under ${superiors} superior ${superiors === 1 ? "category" : "categories"}${others ? ` + ${others} other ${others === 1 ? "category" : "categories"}` : ""}`
      : `${code.options.length} ${code.options.length === 1 ? "category" : "categories"}`);
  }
  if (code.scale) parts.push(`${code.scale.min}–${code.scale.max}`);
  if (code.unit) parts.push(`coded on ${UNIT_SHORT[code.unit]}`);
  if (code.condition) {
    const parent = codes.find((c) => c.key === code.condition.codeKey);
    parts.push(`only when ${parent?.name ?? code.condition.codeKey} is ${code.condition.values.map((v) => parent?.options?.find((o) => o.value === v)?.label ?? v).join(" or ")}`);
  }
  return parts.join(" · ");
}

async function setEditor(body, projectId, setId) {
  const { set, codeTypes } = await api("GET", `/api/code-sets/${setId}`);
  state.codeTypes = codeTypes;
  const reload = () => setEditor(body, projectId, setId).catch(fail);
  const name = h("input", { id: "se-name", value: set.name, maxlength: 200 });
  const description = h("textarea", { id: "se-desc", rows: 3 }, set.description);
  const model = h("select", { id: "se-model" }, state.session.models.map((m) => h("option", { value: m.id, selected: m.id === set.ai.model }, m.label)));
  const effort = h("select", { id: "se-effort" }, ["low", "medium", "high"].map((e) => h("option", { value: e, selected: e === set.ai.effort }, e)));
  const saveSet = h("button", { type: "submit" }, "Save");
  const editorHolder = h("div");

  const codeRows = set.codes.map((code, i) => h("div", { class: "code-row" },
    h("div", { class: "code-main" },
      h("strong", {}, code.name), code.version > 1 ? h("span", { class: "badge", title: "Changed since first created; coding from older versions is kept apart in Agreement." }, `v${code.version}`) : null,
      h("div", { class: "small muted" }, codeSummary(code, set.codes)),
      code.definition ? h("div", { class: "small" }, code.definition) : null,
      code.memo ? h("div", { class: "small memo" }, h("strong", {}, "Your notes: "), code.memo) : null,
      code.options?.length ? h("details", { class: "small" }, h("summary", {}, hasHierarchy(code) ? "Show the hierarchy" : "Show the categories"), categoryTree(code)) : null),
    h("div", { class: "code-actions" },
      h("button", { class: "link-button", disabled: i === 0, "aria-label": `Move ${code.name} up`, onclick: async () => { try { await api("POST", `/api/codes/${code.id}/move`, { direction: "up" }); reload(); } catch (err) { fail(err); } } }, "↑"),
      h("button", { class: "link-button", disabled: i === set.codes.length - 1, "aria-label": `Move ${code.name} down`, onclick: async () => { try { await api("POST", `/api/codes/${code.id}/move`, { direction: "down" }); reload(); } catch (err) { fail(err); } } }, "↓"),
      h("button", { onclick: () => { fill(editorHolder, codeEditor(set, code, reload)); editorHolder.scrollIntoView({ behavior: "smooth" }); } }, "Edit"),
      h("button", { class: "link-button danger", onclick: async () => {
        if (!(await confirmDialog(`Delete the code “${code.name}” and all coding done with it?`))) return;
        try {
          await api("DELETE", `/api/codes/${code.id}`);
          reload();
        } catch (err) {
          fail(err);
        }
      } }, "Delete"))));

  fill(body, subtabs(projectId, "codebook"),
    h("p", {}, h("a", { href: `#/p/${projectId}/coding/codebook` }, "← All code sets")),
    h("form", { class: "card", onsubmit: async (e) => {
      e.preventDefault();
      const done = busy(saveSet, "Saving…");
      try {
        await api("PATCH", `/api/code-sets/${setId}`, { name: name.value, description: description.value, ai: { model: model.value, effort: effort.value } });
        toast("Saved.");
        reload();
      } catch (err) {
        fail(err);
        done();
      }
    } },
      h("div", { class: "row" }, h("h2", { style: "margin:0" }, set.name), h("span", { class: "spacer" }), h("span", { class: `badge unit-${set.appliesTo}` }, `applies to ${unitsLabel(set)}`)),
      set.source ? h("p", { class: "small muted" }, h("em", {}, set.source)) : null,
      h("div", { class: "field" }, h("label", { for: "se-name" }, "Name"), name),
      h("div", { class: "field" }, h("label", { for: "se-desc" }, "Description"), description, h("div", { class: "hint" }, "Shown to the AI as the introduction to the coding scheme.")),
      h("details", { class: "more-options" },
        h("summary", {}, "More options", h("span", { class: "small muted" }, ` – the AI coder (now ${state.session.models.find((m) => m.id === set.ai.model)?.label ?? set.ai.model}, ${set.ai.effort} effort)`)),
        h("div", { class: "grid-2" },
          h("div", { class: "field" }, h("label", { for: "se-model" }, "AI coder model"), model),
          h("div", { class: "field" }, h("label", { for: "se-effort" }, "AI coder effort"), effort, h("div", { class: "hint" }, "Higher effort may code more carefully, but is slower and costs more.")))),
      h("div", { class: "row" }, saveSet, h("span", { class: "spacer" }),
        set.inLibrary ? h("span", { class: "small muted" }, `In the library (saved ${new Date(set.inLibrary.savedAt).toLocaleDateString()})`) : null,
        h("button", { type: "button", onclick: () => saveToLibrary(set, reload) }, set.inLibrary ? "Update in library" : "Save to library"))),
    h("div", { class: "card" },
      h("div", { class: "row" }, h("h2", { style: "margin:0" }, `Codes (${set.codes.length})`), h("span", { class: "spacer" }),
        h("button", { class: "primary", onclick: () => { fill(editorHolder, codeEditor(set, null, reload)); editorHolder.scrollIntoView({ behavior: "smooth" }); } }, "+ Add code")),
      set.codes.length ? h("div", { class: "code-list" }, codeRows) : h("p", { class: "muted" }, "No codes yet.")),
    editorHolder);
}

function codeEditor(set, code, reload) {
  const c = code ?? { name: "", definition: "", type: "category", options: [], instructions: "" };
  const name = h("input", { id: "ce-name", value: c.name, maxlength: 120, required: true });
  const definition = h("textarea", { id: "ce-def", rows: 3 }, c.definition);
  const type = h("select", { id: "ce-type" }, Object.entries(state.codeTypes).map(([k, l]) => h("option", { value: k, selected: k === c.type }, l)));
  const instructions = h("textarea", { id: "ce-instr", rows: 2, placeholder: "Optional: extra guidance for the AI, e.g. how to treat borderline cases" }, c.instructions ?? "");
  const memo = h("textarea", { id: "ce-memo", rows: 2, placeholder: "Optional: your own notes on this code, e.g. decisions, open questions, references" }, c.memo ?? "");

  // ---- The categories as an outline you build by hand: indent a category to put it
  // under the one above it (a subordinate category), outdent to move it back up a level.
  // A category moves together with the categories under it.
  const optionList = h("div", { class: "option-list tree" });
  const rows = () => [...optionList.querySelectorAll(".option-row")];
  const levelOf = (r) => Number(r.dataset.level);
  const setLevel = (r, l) => {
    r.dataset.level = String(l);
    r.style.marginLeft = `${l * 1.8}rem`;
    r.classList.toggle("is-sub", l > 0);
  };
  const blockOf = (r) => {
    const all = rows();
    const out = [r];
    for (let j = all.indexOf(r) + 1; j < all.length && levelOf(all[j]) > levelOf(r); j++) out.push(all[j]);
    return out;
  };
  const indent = (r) => {
    const all = rows();
    const prev = all[all.indexOf(r) - 1];
    if (!prev || levelOf(r) > levelOf(prev)) return toast("To make this a subordinate category, the category above it must be at the same level or deeper.", "error");
    const block = blockOf(r);
    if (Math.max(...block.map(levelOf)) + 1 > 2) return toast("Categories can be nested at most three levels deep.", "error");
    block.forEach((x) => setLevel(x, levelOf(x) + 1));
  };
  const outdent = (r) => {
    if (!levelOf(r)) return;
    blockOf(r).forEach((x) => setLevel(x, levelOf(x) - 1));
  };
  const move = (r, direction) => {
    const all = rows();
    const block = blockOf(r);
    if (direction === "up") {
      const i = all.indexOf(r);
      let j = i - 1;
      while (j >= 0 && levelOf(all[j]) > levelOf(r)) j--;
      if (j < 0 || levelOf(all[j]) !== levelOf(r)) return;
      all[j].before(...block);
    } else {
      const next = all[all.indexOf(block[block.length - 1]) + 1];
      if (!next || levelOf(next) !== levelOf(r)) return;
      blockOf(next).at(-1).after(...block);
    }
  };
  const iconButton = (label, text, onclick) => h("button", { type: "button", class: "link-button tree-btn", title: label, "aria-label": label, onclick }, text);
  const makeRow = (o, level) => {
    const row = h("div", { class: "option-row", "data-value": o.value ?? "" },
      h("input", { class: "opt-label", value: o.label ?? "", placeholder: level ? "Subordinate category" : "Category", "aria-label": "Category" }),
      h("input", { class: "opt-def", value: o.definition ?? "", placeholder: "Definition or example (optional)", "aria-label": "Definition" }),
      h("div", { class: "tree-actions" },
        iconButton("Move out a level", "←", () => outdent(row)),
        iconButton("Put under the category above (subordinate)", "→", () => indent(row)),
        iconButton("Move up", "↑", () => move(row, "up")),
        iconButton("Move down", "↓", () => move(row, "down")),
        iconButton("Add a subordinate category", "+ sub", () => {
          if (levelOf(row) >= 2) return toast("Categories can be nested at most three levels deep.", "error");
          const child = makeRow({}, levelOf(row) + 1);
          blockOf(row).at(-1).after(child);
          child.querySelector(".opt-label").focus();
        }),
        h("button", { type: "button", class: "link-button danger", onclick: () => {
          // Its subordinate categories stay, one level up.
          blockOf(row).slice(1).forEach((x) => setLevel(x, levelOf(x) - 1));
          row.remove();
        } }, "Remove")));
    setLevel(row, level);
    return row;
  };
  for (const o of c.options ?? []) optionList.append(makeRow(o, depthOf(c.options, o.value)));
  const addOption = () => {
    const row = makeRow({}, 0);
    optionList.append(row);
    row.querySelector(".opt-label").focus();
  };
  // Each category's superior category is the nearest category above it one level up.
  const optionPayload = () => {
    const all = rows();
    return all.map((r, i) => {
      let parent = "";
      for (let j = i - 1; j >= 0; j--) {
        if (levelOf(all[j]) === levelOf(r) - 1) {
          parent = all[j].dataset.value || all[j].querySelector(".opt-label").value.trim();
          break;
        }
      }
      return { value: r.dataset.value || undefined, label: r.querySelector(".opt-label").value, definition: r.querySelector(".opt-def").value, parent };
    });
  };
  const scaleMin = h("input", { id: "ce-min", type: "number", min: 0, max: 9, value: c.scale?.min ?? 1 });
  const scaleMax = h("input", { id: "ce-max", type: "number", min: 1, max: 10, value: c.scale?.max ?? 5 });
  const minLabel = h("input", { id: "ce-minl", value: c.scale?.minLabel ?? "", placeholder: "e.g. Not at all" });
  const maxLabel = h("input", { id: "ce-maxl", value: c.scale?.maxLabel ?? "", placeholder: "e.g. Completely" });
  // What the code is coded on: normally the set's unit; a set can also hold codes for another unit
  // (e.g. conversation outcomes in a set of reply evaluations).
  const unitOf = (x) => x.unit ?? set.appliesTo;
  const unitSel = h("select", { id: "ce-unit" }, Object.entries(UNIT_SHORT).map(([k, l]) => h("option", { value: k, selected: k === unitOf(c) }, `${l[0].toUpperCase()}${l.slice(1)}${k === set.appliesTo ? " (the set's unit)" : ""}`)));
  const parents = set.codes.filter((p) => p.key !== c.key && ["category", "multi", "yes_no"].includes(p.type));
  const condParent = h("select", { id: "ce-cond" });
  const drawParents = () => {
    const keep = condParent.value || c.condition?.codeKey;
    fill(condParent, h("option", { value: "" }, "Always"), parents.filter((p) => unitOf(p) === unitSel.value).map((p) => h("option", { value: p.key, selected: keep === p.key }, `Only when “${p.name}” is…`)));
  };
  drawParents();
  unitSel.addEventListener("change", () => { drawParents(); drawCondValues(); });
  const condValues = h("div", { class: "check-list" });
  const drawCondValues = () => {
    const parent = parents.find((p) => p.key === condParent.value);
    const opts = parent ? (parent.type === "yes_no" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : parent.options) : [];
    fill(condValues, opts.map((o) => h("label", { class: "check" }, h("input", { type: "checkbox", value: o.value, style: "width:auto", checked: c.condition?.codeKey === parent.key && c.condition.values.includes(o.value) }), ` ${o.label}`)));
  };
  condParent.addEventListener("change", drawCondValues);
  drawCondValues();
  const optionsBox = h("div", { class: "field" }, h("label", {}, "Categories"),
    h("div", { class: "hint", style: "margin:0 0 0.4rem" }, "Build the hierarchy yourself: → puts a category under the one above it (a subordinate category), ← moves it back up a level, ↑ ↓ reorder, “+ sub” adds a subordinate category. Up to three levels. Coders can choose either level, and Agreement is also measured at the level of superior categories."),
    optionList, h("button", { type: "button", onclick: () => addOption() }, "+ Category"));
  const scaleBox = h("div", { class: "grid-4" },
    h("div", { class: "field" }, h("label", { for: "ce-min" }, "From"), scaleMin), h("div", { class: "field" }, h("label", { for: "ce-minl" }, "meaning"), minLabel),
    h("div", { class: "field" }, h("label", { for: "ce-max" }, "To"), scaleMax), h("div", { class: "field" }, h("label", { for: "ce-maxl" }, "meaning"), maxLabel));
  // style.display, not the hidden attribute: the grid layout would override "hidden".
  const showType = () => {
    optionsBox.style.display = ["category", "multi"].includes(type.value) ? "" : "none";
    scaleBox.style.display = type.value === "scale" ? "" : "none";
  };
  type.addEventListener("change", showType);
  showType();
  const save = h("button", { class: "primary", type: "submit" }, code ? "Save code" : "Add code");
  const currentPayload = () => {
    const payload = {
      name: name.value, definition: definition.value, type: type.value, instructions: instructions.value, memo: memo.value, unit: unitSel.value,
      options: optionPayload(),
      scale: { min: Number(scaleMin.value), max: Number(scaleMax.value), minLabel: minLabel.value, maxLabel: maxLabel.value },
      condition: condParent.value ? { codeKey: condParent.value, values: [...condValues.querySelectorAll("input:checked")].map((i) => i.value) } : null,
    };
    if (payload.condition && !payload.condition.values.length) payload.condition = null;
    return payload;
  };
  // The AI drafts the instructions from the definition and categories as they are in the form.
  const draft = h("button", { type: "button", class: "small", onclick: async () => {
    if (instructions.value.trim() && !(await confirmDialog("Replace your instructions with an AI draft? The draft builds on what you have written.", "Draft"))) return;
    const done = busy(draft, "Drafting…");
    try {
      const r = await api("POST", `/api/code-sets/${set.id}/draft-instructions`, currentPayload());
      instructions.value = r.instructions;
      instructions.focus();
      toast("Draft added. Edit it as you like, then save the code.");
    } catch (err) {
      fail(err);
    }
    done();
  } }, "Draft with AI");
  const holder = h("form", { class: "card code-editor", onsubmit: async (e) => {
    e.preventDefault();
    const payload = currentPayload();
    const done = busy(save, "Saving…");
    try {
      if (code) await api("PATCH", `/api/codes/${code.id}`, payload);
      else await api("POST", `/api/code-sets/${set.id}/codes`, payload);
      toast(code ? "Code saved." : "Code added.");
      reload();
    } catch (err) {
      fail(err);
      done();
    }
  } },
    h("h2", {}, code ? `Edit “${code.name}”` : "New code"),
    code && code.version >= 1 ? h("p", { class: "hint" }, "Changing the name, definition, type, categories, scale, condition or instructions makes a new version of the code. Existing coding is kept, and Agreement compares only coding done with the same version.") : null,
    h("div", { class: "grid-2" }, h("div", { class: "field" }, h("label", { for: "ce-name" }, "Name"), name), h("div", { class: "field" }, h("label", { for: "ce-type" }, "Result type"), type)),
    h("div", { class: "field" }, h("label", { for: "ce-def" }, "Definition"), definition),
    optionsBox,
    scaleBox,
    h("div", { class: "field" },
      h("div", { class: "row label-row" }, h("label", { for: "ce-instr" }, "Instructions for the AI coder"), h("span", { class: "spacer" }), draft),
      instructions,
      h("div", { class: "hint" }, "“Draft with AI” writes decision rules and borderline cases from your definition and categories (a few pence). Check and edit the draft: it is used for AI coding once you save the code.")),
    // Rarely needed: a condition, and coding on another unit than the set's.
    h("details", { class: "more-options", open: c.condition || (c.unit && c.unit !== set.appliesTo) ? true : undefined },
      h("summary", {}, "More options", h("span", { class: "small muted" }, " – when the code applies; coding it on another unit")),
      parents.length ? h("div", { class: "field" }, h("label", { for: "ce-cond" }, "Applies"), condParent, condValues) : null,
      h("div", { class: "field" }, h("label", { for: "ce-unit" }, "Coded on"), unitSel,
        h("div", { class: "hint" }, "Choose another unit to code this once per whole conversation (or per message) in the same set. Coding, AI coding and Agreement then show each unit separately."))),
    h("div", { class: "field" }, h("label", { for: "ce-memo" }, "Your notes on this code"), memo, h("div", { class: "hint" }, "For you only: not shown to the AI, and changing them does not make a new version of the code.")),
    h("div", { class: "row end" }, h("button", { type: "button", onclick: () => holder.remove() }, "Cancel"), save));
  return holder;
}

// ---------- code by hand ----------

function filterBar(projectId, part, set, params, statusOptions) {
  const change = (key) => (e) => {
    const next = new URLSearchParams(params);
    if (e.target.value) next.set(key, e.target.value);
    else next.delete(key);
    next.delete("unit");
    go(projectId, part, set.id, next);
  };
  return h("div", { class: "grid-2 filters" },
    h("div", { class: "field" }, h("label", { for: "cf-kind" }, "Interactions"), h("select", { id: "cf-kind", onchange: change("kind") }, TYPE_FILTER.map(([v, l]) => h("option", { value: v, selected: (params.get("kind") || "") === v }, l)))),
    h("div", { class: "field" }, h("label", { for: "cf-status" }, "Show"), h("select", { id: "cf-status", onchange: change("status") }, statusOptions.map(([v, l]) => h("option", { value: v, selected: (params.get("status") ?? statusOptions[0][0]) === v }, l)))));
}

function codeControl(code, value, onChange) {
  const id = `cv-${code.key}`;
  const hint = code.definition ? h("div", { class: "hint" }, code.definition) : null;
  // Superior categories are shown in bold, with their subordinate categories indented under them.
  // Either level can be chosen: the most specific where possible, the superior one if that is all you can say.
  const choiceClass = (o) => {
    if (code.type === "yes_no") return "choice";
    const d = depthOf(code.options, o.value);
    const superior = code.options.some((x) => x.parent === o.value);
    return `choice level-${d}${superior ? " superior" : ""}`;
  };
  const hierarchyHint = hasHierarchy(code) ? h("div", { class: "hint" }, code.type === "multi"
    ? "Tick the most specific categories that apply. Tick a superior category (in bold) on its own only if none of its subordinate categories fits."
    : "Choose the most specific category that applies, or a superior category (in bold) if none of its subordinate categories fits.") : null;
  if (code.type === "category" || code.type === "yes_no") {
    const opts = code.type === "yes_no" ? [{ value: true, label: "Yes" }, { value: false, label: "No" }] : code.options;
    return h("fieldset", { class: "code-field" }, h("legend", {}, code.name), hint, hierarchyHint,
      h("div", { class: "choice-list" }, opts.map((o) => h("label", { class: choiceClass(o), title: o.definition || "" },
        h("input", { type: "radio", name: id, checked: value === o.value, onchange: () => onChange(o.value) }),
        h("span", {}, o.label, o.definition ? h("span", { class: "choice-def" }, o.definition) : null)))),
      value !== undefined ? h("button", { type: "button", class: "link-button small", onclick: () => onChange(undefined) }, "Clear") : null);
  }
  if (code.type === "multi") {
    const current = new Set(value ?? []);
    return h("fieldset", { class: "code-field" }, h("legend", {}, code.name), hint, hierarchyHint,
      h("div", { class: "choice-list" }, code.options.map((o) => h("label", { class: choiceClass(o), title: o.definition || "" },
        h("input", { type: "checkbox", checked: current.has(o.value), onchange: (e) => { if (e.target.checked) current.add(o.value); else current.delete(o.value); onChange([...current]); } }),
        h("span", {}, o.label, o.definition ? h("span", { class: "choice-def" }, o.definition) : null)))));
  }
  if (code.type === "scale") {
    const points = Array.from({ length: code.scale.max - code.scale.min + 1 }, (_, i) => code.scale.min + i);
    return h("fieldset", { class: "code-field" }, h("legend", {}, code.name), hint,
      h("div", { class: "scale-row" },
        code.scale.minLabel ? h("span", { class: "small muted" }, code.scale.minLabel) : null,
        points.map((n) => h("label", { class: "scale-point" }, h("input", { type: "radio", name: id, checked: value === n, onchange: () => onChange(n) }), h("span", {}, n))),
        code.scale.maxLabel ? h("span", { class: "small muted" }, code.scale.maxLabel) : null));
  }
  if (code.type === "number") {
    return h("div", { class: "code-field" }, h("label", { for: id }, code.name), hint, h("input", { id, type: "number", value: value ?? "", oninput: (e) => onChange(e.target.value === "" ? undefined : Number(e.target.value)) }));
  }
  return h("div", { class: "code-field" }, h("label", { for: id }, code.name), hint, h("textarea", { id, rows: 2, oninput: (e) => onChange(e.target.value || undefined) }, value ?? ""));
}

function unitPreview(unit) {
  if (unit.userText) return `${unit.userText} → ${unit.text}`;
  return unit.text;
}

async function handPage(body, projectId, sets, set) {
  const params = query();
  if (!params.has("status")) params.set("status", "not_coded_by_me");
  const keys = selectedKeys(set, params);
  const codes = scoped(set, keys);
  const offset = Number(params.get("offset")) || 0;
  const list = await api("GET", `/api/code-sets/${set.id}/units?${new URLSearchParams([...params].filter(([k]) => k !== "unit" && k !== "level"))}&level=${set.appliesTo}&limit=50&offset=${offset}`);
  const unitId = params.get("unit") || list.units[0]?.unitId;
  const pane = h("div", { class: "card code-pane" });
  const unitList = h("div", { class: "card unit-list" },
    h("div", { class: "small muted", style: "margin-bottom:0.4rem" }, countUnits(set.appliesTo, list.total)),
    list.units.length
      ? list.units.map((u) => h("a", {
          class: `unit-item ${u.unitId === unitId ? "active" : ""}`,
          href: `#/p/${projectId}/coding/hand/${set.id}?${new URLSearchParams([...params, ["unit", u.unitId]].filter(([k, v]) => k !== "unit" || v === u.unitId))}`,
        },
          h("div", { class: "unit-text" }, unitPreview(u)),
          h("div", { class: "meta" }, Object.keys(u.human).length ? h("span", { class: "badge ok" }, "coded") : h("span", { class: "badge" }, "not coded"),
            Object.keys(u.ai).length ? h("span", { class: "badge accent" }, "AI") : null, u.isExample ? h("span", { class: "badge warn" }, "example") : null)))
      : h("p", { class: "muted small" }, "Nothing to show with these filters."),
    list.total > offset + 50 || offset ? h("div", { class: "row" },
      offset ? h("button", { onclick: () => { params.set("offset", Math.max(0, offset - 50)); go(projectId, "hand", set.id, params); } }, "Previous") : null,
      list.total > offset + 50 ? h("button", { onclick: () => { params.set("offset", offset + 50); go(projectId, "hand", set.id, params); } }, "Next") : null) : null);

  fill(body, subtabs(projectId, "hand", set.id, set),
    h("div", { class: "card" },
      h("div", { class: "grid-2" }, setPicker(sets, set.id, (id) => go(projectId, "hand", id, new URLSearchParams([["status", params.get("status")]]))),
        h("div", { class: "field" }, h("label", {}, "Unit"), h("div", { class: "muted small", style: "padding-top:0.5rem" }, `This set codes ${UNIT_SHORT[set.appliesTo]}. ${plural(set.codes.length, "code")}.`))),
      filterBar(projectId, "hand", set, params, [["not_coded_by_me", "Not yet coded by me (with these codes)"], ["coded_by_me", "Coded by me"], ["examples", "My examples for the AI"], ["coded_by_ai", "Coded by the AI"], ["", "All"]]),
      codePicker(set, keys, (k) => go(projectId, "hand", set.id, withCodes(params, k)))),
    h("div", { class: "coding-layout" }, unitList, pane));

  if (!set.codes.length) {
    fill(pane, h("p", {}, "This set has no codes yet. "), h("a", { href: `#/p/${projectId}/coding/codebook/${set.id}` }, "Add codes"));
    return;
  }
  if (!unitId) {
    fill(pane, h("div", { class: "empty" }, "Nothing to code with these filters."));
    return;
  }
  const unit = list.units.find((u) => u.unitId === unitId) ?? (await api("GET", `/api/code-sets/${set.id}/units?unitId=${encodeURIComponent(unitId)}&level=${set.appliesTo}`)).units[0];
  if (!unit) {
    fill(pane, h("p", {}, "That item is not available."));
    return;
  }
  const { messages } = await api("GET", `/api/conversations/${unit.conversationId}`);

  // The unit in its conversation, with the unit highlighted.
  const targetIdx = set.appliesTo === "conversation" ? null : unit.idx;
  const context = h("div", { class: "chat-log context" }, messages.map((m) => {
    const view = messageView(m);
    const isTarget = targetIdx === null || m.idx === targetIdx || (set.appliesTo === "pair" && m.idx === targetIdx - 1);
    view.classList.add(isTarget ? "target" : "context-msg");
    if (isTarget) view.dataset.messageId = m.id;
    view.querySelectorAll("details").forEach((d) => { if (!(m.idx === targetIdx)) d.remove(); });
    return view;
  }));

  const values = Object.fromEntries(Object.entries(unit.human).map(([k, v]) => [k, v.value]));
  // Notes per code for this unit (why you chose it, doubts, things to discuss).
  const notes = Object.fromEntries(Object.entries(unit.human).filter(([, v]) => v.explanation).map(([k, v]) => [k, v.explanation]));
  const openNotes = new Set(Object.keys(notes));
  // Passages highlighted as evidence, per code: select words in the message, then “+ Highlight”.
  const highlights = Object.fromEntries(Object.entries(unit.human).map(([k, v]) => [k, v.highlights ?? []]));
  let lastSelection = null;
  const onSelect = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const node = sel.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    const msg = node?.closest?.("[data-message-id]");
    const text = sel.toString().trim();
    if (msg && context.contains(msg) && text) lastSelection = { messageId: msg.dataset.messageId, text: text.slice(0, 1000) };
  };
  document.addEventListener("selectionchange", onSelect);
  window.addEventListener("hashchange", () => document.removeEventListener("selectionchange", onSelect), { once: true });
  const paintHighlights = () => {
    context.querySelectorAll("mark.hl").forEach((m) => m.replaceWith(...m.childNodes));
    context.normalize();
    for (const code of codes) {
      for (const x of highlights[code.key] ?? []) {
        const bubble = context.querySelector(`[data-message-id="${CSS.escape(x.messageId)}"] .bubble`);
        if (bubble) markText(bubble, x.text, code.name);
      }
    }
  };
  const form = h("div", { class: "code-form" });
  let showAi = false;
  const drawForm = () => {
    fill(form, codes.map((code) => {
      if (!conditionMet(code, values, set.codes)) return null;
      const control = codeControl(code, values[code.key], (v) => {
        if (v === undefined) delete values[code.key];
        else values[code.key] = v;
        drawForm();
      });
      if (openNotes.has(code.key)) {
        control.append(h("div", { class: "code-note" },
          h("label", { class: "small", for: `cn-${code.key}` }, "Note"),
          h("textarea", { id: `cn-${code.key}`, rows: 2, placeholder: "Why this code, doubts, things to discuss…", oninput: (e) => { notes[code.key] = e.target.value; } }, notes[code.key] ?? "")));
      } else {
        control.append(h("button", { type: "button", class: "link-button small note-add", onclick: () => { openNotes.add(code.key); drawForm(); document.getElementById(`cn-${code.key}`)?.focus(); } }, "+ Note"));
      }
      if (values[code.key] !== undefined) {
        const quotes = highlights[code.key] ?? [];
        control.append(h("div", { class: "hl-box" },
          quotes.map((x, i) => h("span", { class: "hl-chip" }, `“${x.text.length > 80 ? `${x.text.slice(0, 80)}…` : x.text}”`,
            h("button", { type: "button", class: "link-button", "aria-label": "Remove this highlight", onclick: () => { quotes.splice(i, 1); drawForm(); paintHighlights(); } }, "×"))),
          h("button", { type: "button", class: "link-button small", title: "Select words in the message above first", onmousedown: (e) => e.preventDefault(), onclick: () => {
            onSelect();
            if (!lastSelection) return toast("Select words in the message above first, then click “+ Highlight”.", "error");
            (highlights[code.key] ??= []).push(lastSelection);
            lastSelection = null;
            window.getSelection()?.removeAllRanges();
            drawForm();
            paintHighlights();
          } }, "+ Highlight")));
      }
      const ai = unit.ai[code.key];
      if (showAi && Object.keys(unit.ai).length) {
        control.append(h("div", { class: `ai-note ${ai && JSON.stringify(ai.value) === JSON.stringify(values[code.key]) ? "same" : ""}` },
          h("strong", {}, "AI: "), ai ? formatValue(code, ai.value) : "not applicable", ai?.explanation ? h("span", { class: "muted" }, ` – ${ai.explanation}`) : null));
      }
      return control;
    }));
  };
  drawForm();
  paintHighlights();
  const example = h("input", { type: "checkbox", id: "cx-example", checked: unit.isExample, style: "width:auto" });
  const aiToggle = Object.keys(unit.ai).length ? h("label", { class: "check small" }, h("input", { type: "checkbox", style: "width:auto", onchange: (e) => { showAi = e.target.checked; drawForm(); } }), " Show the AI's codes") : null;
  const save = h("button", { class: "primary", type: "button", onclick: async () => {
    const done = busy(save, "Saving…");
    try {
      // Only the codes on screen are saved; your other codes on this unit stay as they are.
      await api("PUT", `/api/code-sets/${set.id}/units/${unit.unitId}`, { values, notes, highlights, isExample: example.checked, codeKeys: codes.map((c) => c.key), level: set.appliesTo });
      toast("Saved.");
      // Next: the following unit in the list (the saved one may drop out of a "not yet coded" list).
      const i = list.units.findIndex((u) => u.unitId === unit.unitId);
      const next = list.units[i + 1] ?? (params.get("status") === "not_coded_by_me" ? null : list.units[i]);
      const p = new URLSearchParams(params);
      if (next && next.unitId !== unit.unitId) p.set("unit", next.unitId);
      else p.delete("unit");
      go(projectId, "hand", set.id, p);
      if (`#/p/${projectId}/coding/hand/${set.id}?${p}` === location.hash) codingTab(body, projectId, null, ["hand", set.id]).catch(fail);
    } catch (err) {
      fail(err);
      done();
    }
  } }, "Save and next");

  fill(pane,
    h("div", { class: "row" }, h("strong", {}, unit.title), h("span", { class: "badge" }, unit.kind ?? unit.source), h("span", { class: "spacer" }), aiToggle),
    context,
    h("p", { class: "hint hl-tip" }, "To mark evidence, select words in the highlighted message, then click “+ Highlight” under the code they support."),
    form,
    h("div", { class: "row code-save" },
      h("label", { class: "check", for: "cx-example" }, example, " Use as an example for the AI"),
      h("span", { class: "spacer" }), save),
    h("p", { class: "hint" }, "Examples show the AI how you apply the codes. Pick clear cases, and some borderline ones with a note in the codebook. The AI sees up to 8 of your most recent examples."));
}

// ---------- AI coding ----------

async function fetchUnitIds(setId, params, max) {
  const ids = [];
  let offset = 0;
  while (ids.length < max) {
    const page = await api("GET", `/api/code-sets/${setId}/units?${params}&limit=200&offset=${offset}`);
    ids.push(...page.units.map((u) => u.unitId));
    if (page.units.length < 200) break;
    offset += 200;
  }
  return ids.slice(0, max);
}

async function aiPage(body, projectId, sets, set) {
  const params = query();
  if (!params.has("status")) params.set("status", "not_coded_by_ai");
  const filterParams = new URLSearchParams([...params].filter(([k]) => ["kind", "status", "codes", "level"].includes(k)));
  const keys = selectedKeys(set, params);
  const codeKeys = keys ? scoped(set, keys).map((c) => c.key) : undefined;
  const { total, units } = await api("GET", `/api/code-sets/${set.id}/units?${filterParams}&limit=1`);
  const count = h("input", { id: "ai-count", type: "number", min: 1, max: Math.max(1, total), value: Math.min(total, 20) });
  const estimateText = h("div", { class: "small muted" });
  const updateEstimate = async () => {
    const n = Math.min(Number(count.value) || 0, total);
    if (!n || !units[0]) {
      estimateText.textContent = "";
      return;
    }
    try {
      const e = await api("POST", `/api/code-sets/${set.id}/estimate`, { count: n, unitId: units[0].unitId, codeKeys, level: set.appliesTo });
      estimateText.textContent = `Estimated cost: about $${e.costUsd.toFixed(2)} for ${countUnits(set.appliesTo, n)} with ${e.model}. The AI will see ${e.exampleCount} of your example${e.exampleCount === 1 ? "" : "s"}.`;
    } catch {
      estimateText.textContent = "";
    }
  };
  count.addEventListener("change", updateEstimate);
  const progressHolder = h("div");
  const start = h("button", { class: "primary", type: "button", disabled: !total, onclick: async () => {
    const n = Math.min(Number(count.value) || 0, total);
    if (!n) return;
    start.disabled = true;
    const ids = await fetchUnitIds(set.id, filterParams, n);
    let finished = 0;
    let failed = 0;
    let lastError = "";
    let stop = false;
    const bar = h("span");
    const text = h("div", { class: "small muted" });
    const stopButton = h("button", { type: "button", onclick: () => { stop = true; stopButton.disabled = true; stopButton.textContent = "Stopping…"; } }, "Stop");
    fill(progressHolder, h("div", { class: "card run-progress" }, h("div", { class: "progress", style: "margin-bottom:0.5rem" }, bar), text, h("div", { class: "row", style: "margin-top:0.6rem" }, stopButton)));
    const report = () => {
      bar.style.width = `${Math.round(((finished + failed) / ids.length) * 100)}%`;
      text.textContent = `${finished} of ${ids.length} coded${failed ? ` · ${failed} failed (${lastError})` : ""}`;
    };
    report();
    const queue = [...ids];
    const worker = async () => {
      while (queue.length && !stop) {
        const id = queue.shift();
        for (let attempt = 0; ; attempt++) {
          try {
            await api("POST", `/api/code-sets/${set.id}/units/${id}/ai`, { level: set.appliesTo, ...(codeKeys ? { codeKeys } : {}) });
            finished++;
            break;
          } catch (err) {
            if (err.status === 401) throw err;
            lastError = err.message;
            if (err.status === 429) {
              await sleep(10_000);
              continue;
            }
            if (attempt >= 1) {
              failed++;
              break;
            }
            await sleep(1500);
          }
        }
        report();
      }
    };
    try {
      await Promise.all([worker(), worker(), worker()]);
      toast(stop ? "Stopped." : `AI coding finished: ${countUnits(set.appliesTo, finished)}${failed ? `, ${failed} failed` : ""}.`, failed ? "error" : "");
    } catch (err) {
      fail(err);
    }
    codingTab(body, projectId, null, ["ai", set.id]).catch(fail);
  } }, "Start AI coding");

  fill(body, subtabs(projectId, "ai", set.id, set),
    h("div", { class: "card" },
      setPicker(sets, set.id, (id) => go(projectId, "ai", id, filterParams)),
      h("p", { class: "muted" }, `The AI codes ${UNIT_SHORT[set.appliesTo]} with ${codeKeys ? `${plural(codeKeys.length, "code")} chosen from` : `the ${plural(set.codes.length, "code")} in`} this set, following the definitions and the examples you marked in Code by hand. It gives a short reason for each code. It does not see the interaction type, persona or scenario, only the conversation itself${set.appliesTo === "pair" || set.appliesTo === "bot" ? ", plus the passages and system instructions the bot had" : ""}.`),
      h("p", { class: "small" }, `AI coder: ${state.session.models.find((m) => m.id === set.ai.model)?.label ?? set.ai.model}, effort ${set.ai.effort}. `, h("a", { href: `#/p/${projectId}/coding/codebook/${set.id}` }, "Change")),
      filterBar(projectId, "ai", set, params, [["not_coded_by_ai", "Not yet coded by the AI (with these codes)"], ["coded_by_me", "Coded by me (to compare with the AI)"], ["", "All (re-code)"]]),
      codePicker(set, keys, (k) => go(projectId, "ai", set.id, withCodes(params, k))),
      h("p", {}, h("strong", {}, countUnits(set.appliesTo, total)), " match."),
      h("div", { class: "row" }, h("div", { class: "field", style: "max-width:160px;margin:0" }, h("label", { for: "ai-count" }, "How many to code"), count), start),
      estimateText,
      set.examples ? null : h("p", { class: "notice warn small" }, "You have not marked any examples yet. The AI will code from the definitions alone. For better agreement, code some units yourself and tick “Use as an example for the AI”.")),
    progressHolder);
  updateEstimate();
}

// ---------- agreement ----------

function kappaCell(r) {
  if (r.kappa === null || r.kappa === undefined) return h("span", { class: "muted" }, r.type === "comment" ? "not applicable" : "–");
  const cls = r.kappa > 0.6 ? "ok" : r.kappa > 0.4 ? "warn" : "danger";
  return h("span", {}, h("span", { class: `badge ${cls}` }, r.kappa.toFixed(2)), " ", h("span", { class: "small muted" }, r.interpretation + (r.weighted ? " (weighted)" : r.meanOverOptions ? " (mean over categories)" : "")),
    r.n < 20 ? h("div", { class: "small muted" }, "Few items: treat with caution.") : null);
}

async function agreementPage(body, projectId, sets, set) {
  const data = await api("GET", `/api/code-sets/${set.id}/agreement?level=${set.appliesTo}`);
  const reload = () => agreementTab(body, projectId, set.id).catch(fail);
  const codesByKey = Object.fromEntries(set.codes.map((c) => [c.key, c]));
  const rows = data.codes.map((r) => {
    const code = codesByKey[r.key];
    const detail = h("div", { class: "disagreements", hidden: true });
    const toggle = r.disagreements.length ? h("button", { class: "link-button small", onclick: () => { detail.hidden = !detail.hidden; } }, `${plural(r.disagreements.length, "disagreement")}`) : h("span", { class: "small muted" }, r.n ? "none" : "");
    fill(detail,
      r.perOption ? h("div", { class: "table-wrap" }, h("table", { class: "small" }, h("thead", {}, h("tr", {}, h("th", {}, "Category"), h("th", {}, "Agreement"), h("th", {}, "Kappa"))),
        h("tbody", {}, r.perOption.filter((o) => o.used).map((o) => h("tr", {}, h("td", {}, o.label), h("td", {}, `${Math.round(o.percentAgreement * 100)}%`), h("td", {}, kappaCell({ ...o, type: "category" }))))))) : null,
      r.disagreements.map((d) => h("div", { class: "disagreement" },
        h("div", { class: "unit-text" }, d.text),
        h("div", { class: "grid-2" },
          h("div", {}, h("div", { class: "fact-label" }, "You"), formatValue(code, d.human), d.humanNote ? h("div", { class: "small muted" }, `Your note: ${d.humanNote}`) : null),
          h("div", {}, h("div", { class: "fact-label" }, "AI"), formatValue(code, d.ai), d.explanation ? h("div", { class: "small muted" }, d.explanation) : null)),
        h("div", { class: "row" },
          h("a", { class: "button", href: `#/p/${projectId}/coding/hand/${set.id}?status=&unit=${d.unitId}` }, "Look again"),
          h("button", { onclick: async (e) => {
            const done = busy(e.target, "Saving…");
            try {
              await api("POST", `/api/code-sets/${set.id}/units/${d.unitId}/accept-ai`, { codeKey: r.key, level: set.appliesTo });
              toast("Changed your code to the AI's.");
              reload();
            } catch (err) {
              fail(err);
              done();
            }
          } }, "Accept the AI's code"),
          h("button", { onclick: async (e) => {
            try {
              await api("POST", `/api/code-sets/${set.id}/units/${d.unitId}/example`, { isExample: true });
              e.target.disabled = true;
              e.target.textContent = "Marked as example";
            } catch (err) {
              fail(err);
            }
          } }, "Keep mine, use as example")))));
    return [
      h("tr", {},
        h("td", {}, h("strong", {}, r.name), r.outdated ? h("div", { class: "small muted" }, `${r.outdated} coded with an older version, not counted`) : null),
        h("td", {}, r.n),
        h("td", {}, r.percentAgreement === null || r.percentAgreement === undefined ? "–" : `${Math.round(r.percentAgreement * 100)}%`),
        h("td", {}, kappaCell(r)),
        h("td", {}, toggle)),
      r.superior ? h("tr", { class: "superior-row" },
        h("td", {}, h("span", { class: "small" }, "↳ at the level of superior categories"), h("div", { class: "small muted" }, r.superior.categories.join(" / "))),
        h("td", {}, r.superior.n),
        h("td", {}, r.superior.percentAgreement === null || r.superior.percentAgreement === undefined ? "–" : `${Math.round(r.superior.percentAgreement * 100)}%`),
        h("td", {}, kappaCell({ ...r.superior, type: r.type })),
        h("td", {})) : null,
      h("tr", { class: "detail-row" }, h("td", { colspan: 5 }, detail)),
    ];
  });

  fill(body, subtabs(projectId, "agreement", set.id, set),
    h("div", { class: "row export-bar" }, h("span", { class: "spacer" }), exportMenu([
      ["Agreement and disagreements (Excel)", `/api/code-sets/${set.id}/agreement/export?level=${set.appliesTo}`],
      ["Agreement (CSV)", `/api/code-sets/${set.id}/agreement/export?level=${set.appliesTo}&format=csv`],
      ["Disagreements (CSV)", `/api/code-sets/${set.id}/agreement/export?level=${set.appliesTo}&format=csv&table=1`],
    ])),
    h("div", { class: "card" },
      setPicker(sets, set.id, (id) => go(projectId, "agreement", id)),
      h("p", {}, h("strong", {}, countUnits(set.appliesTo, data.unitsCodedByBoth)), " coded by both you and the AI."),
      h("p", { class: "small muted" }, "Cohen's kappa corrects agreement for chance. Scales use weighted kappa (near-misses count partly); multi-choice codes are compared category by category. Labels follow Landis & Koch (1977): slight, fair, moderate, substantial, almost perfect. For conditional codes, whether the code applies at all is part of the comparison."),
      data.unitsCodedByBoth
        ? h("div", { class: "table-wrap" }, h("table", { class: "agreement" },
            h("thead", {}, h("tr", {}, h("th", {}, "Code"), h("th", {}, "Units"), h("th", {}, "Agreement"), h("th", {}, "Cohen's kappa"), h("th", {}, "Disagreements"))),
            h("tbody", {}, rows.flat())))
        : h("p", { class: "notice" }, `Code some ${UNIT_WORDS[set.appliesTo]?.[1] ?? "items"} yourself (Code by hand) and have the AI code the same ones (AI coding, “Coded by me”), then come back here.`)));
}

