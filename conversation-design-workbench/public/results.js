// Stage 4 pages: standard measures, coded results compared across groups, and Find & read.

import { h, api, fail, plural, fill, when } from "./ui.js";
import { formatValue, markText, agreementTab, noCodingYet, RESULTS_PARTS } from "./coding.js";

const PARTS = RESULTS_PARTS;
const TYPES = [["", "All types"], ["real", "Real users"], ["simulated", "Simulated"], ["single_question", "Test questions"], ["live", "Test chats"], ["written", "Written"], ["imported", "Imported"]];
const TYPE_LABEL = Object.fromEntries(TYPES.slice(1));
const GROUPINGS = [["", "No comparison"], ["type", "Type of interaction"], ["origin", "Real users vs created in the workbench"], ["persona", "Persona"], ["version", "Bot version"], ["run", "Run"]];
const UNIT_SHORT = { user: "user messages", bot: "bot replies", pair: "bot replies (with the user message)", conversation: "whole conversations" };
const CODERS = [["human", "Only my coding"], ["ai", "Only the AI's coding"]];

const query = () => new URLSearchParams(location.hash.split("?")[1] || "");
const go = (projectId, part, params) => {
  const p = new URLSearchParams([...params].filter(([, v]) => v));
  location.hash = `#/p/${projectId}/results/${part}${[...p].length ? `?${p}` : ""}`;
};
const pct = (v) => (v === null || v === undefined ? "–" : `${Math.round(v * 100)}%`);
const num = (v) => (v === null || v === undefined ? "–" : Number(v).toLocaleString(undefined, { maximumFractionDigits: 1 }));

function select(id, options, value, onchange) {
  return h("select", { id, onchange: (e) => onchange(e.target.value) }, options.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
}
const field = (id, label, control) => h("div", { class: "field" }, h("label", { for: id }, label), control);

function subtabs(projectId, current) {
  return h("nav", { class: "subtabs", "aria-label": "Results sections" },
    PARTS.map(([k, label]) => h("a", { href: `#/p/${projectId}/results/${k}`, class: k === current ? "active" : "", "aria-current": k === current ? "page" : null }, label)));
}

export async function resultsTab(body, projectId, _overview, extra = []) {
  const part = PARTS.find(([k]) => k === extra[0])?.[0];
  if (!part) {
    location.replace(`#/p/${projectId}/results/measures`);
    return;
  }
  if (part === "measures") return measuresPage(body, projectId);
  if (part === "codes") return codesPage(body, projectId);
  if (part === "agreement") return agreementTab(body, projectId, extra[1]);
  if (part === "export") return exportPage(body, projectId);
  return findPage(body, projectId);
}

// A value with a thin bar for its share (one hue: it shows magnitude, not identity).
function shareCell(share, label, title) {
  return h("td", { class: "num-cell", title },
    h("div", { class: "cell-value" }, label),
    share === null || share === undefined ? null : h("div", { class: "cell-bar", "aria-hidden": "true" }, h("span", { style: `width:${Math.max(0, Math.min(1, share)) * 100}%` })));
}

// ---------- standard measures ----------

async function measuresPage(body, projectId) {
  const params = query();
  const by = params.get("by") ?? "";
  const kind = params.get("kind") ?? "";
  const judgedBy = params.get("judged") === "ai" ? "ai" : "human";
  const qParam = params.get("questionnaire") ?? "";
  const data = await api("GET", `/api/projects/${projectId}/results/measures?${new URLSearchParams([["by", by], ["kind", kind], ["judged", judgedBy === "human" ? "" : judgedBy], ["questionnaire", qParam]].filter(([, v]) => v))}`);
  const groups = data.groups;
  const nav = (changes) => go(projectId, "measures", new URLSearchParams(Object.entries({ by, kind, judged: judgedBy === "human" ? "" : judgedBy, questionnaire: qParam, ...changes })));
  const chosenQ = data.questionnaires.find((q) => q.id === data.questionnaireId);
  const basis = (m) => (m.unit === "reply" || ["fallback", "latency", "bot_length"].includes(m.key) ? "reply" : m.key === "user_length" ? "message" : m.key.startsWith("csat") ? "rating" : m.key.startsWith("q_") ? "questionnaire" : "conversation");

  const row = (m) => h("tr", {},
    h("th", { scope: "row" }, h("a", { href: `#m-${m.key}`, class: "measure-name" }, m.name)),
    groups.map((g) => {
      const v = m.values[g.key];
      const tip = `${m.name}, ${g.label}: based on ${plural(v.n, basis(m))}`;
      if (m.format === "percent") {
        return shareCell(v.value, h("span", {}, h("strong", {}, pct(v.value)), h("span", { class: "n" }, v.n ? ` ${v.count}/${v.n}` : " no data")), tip);
      }
      if (m.format === "count") return h("td", { class: "num-cell" }, h("div", { class: "cell-value" }, h("strong", {}, num(v.value))));
      return h("td", { class: "num-cell", title: tip }, h("div", { class: "cell-value" },
        h("strong", {}, num(v.value)),
        v.median !== undefined && v.median !== null ? h("span", { class: "n" }, ` (${num(v.median)})`) : null,
        h("span", { class: "n block" }, v.n ? `n = ${v.n}` : "no data")));
    }));
  const section = (title, note) => h("tr", { class: "section-row" }, h("th", { scope: "colgroup", colspan: groups.length + 1 }, h("strong", {}, title), note ? h("span", { class: "small muted" }, ` – ${note}`) : null));
  const judgedNote = data.judgedCoded
    ? { human: "your coding", ai: "the AI's coding" }[judgedBy]
    : null;
  const judgedRows = data.judgedCoded
    ? data.judged.map(row)
    : [h("tr", {}, h("td", { colspan: groups.length + 1, class: "small muted" },
        "Nothing coded yet. Add the “Bot reply quality” and “Conversation outcomes” sets from the library (Coding → Codebook) and code interactions by hand or by AI; resolution, groundedness, relevance, safety and the other judged measures then appear here.",
        " ", h("a", { href: `#/p/${projectId}/coding/codebook` }, "Go to Coding")))];

  const defs = (list) => list.flatMap((m) => [
    h("dt", { id: `m-${m.key}` }, m.name),
    h("dd", {}, m.definition, m.source ? h("span", { class: "muted" }, ` Source: ${m.source}.`) : null),
  ]);

  fill(body, subtabs(projectId, "measures"),
    h("div", { class: "card" },
      h("div", { class: "grid-2" },
        field("rm-by", "Compare by", select("rm-by", GROUPINGS, by, (v) => nav({ by: v }))),
        field("rm-kind", "Interactions", select("rm-kind", TYPES, kind, (v) => nav({ kind: v })))),
      h("div", { class: "grid-2" },
        field("rm-judged", "Judged measures use", select("rm-judged", CODERS, judgedBy, (v) => nav({ judged: v === "human" ? "" : v }))),
        data.questionnaires.length
          ? field("rm-questionnaire", "Questionnaire", select("rm-questionnaire", data.questionnaires.map((q) => [q.id, `${q.title}${q.deleted ? " (deleted)" : ""} – answered ${q.answered}×`]), data.questionnaireId, (v) => nav({ questionnaire: v })))
          : h("div")),
      h("p", { class: "small muted" }, "Two kinds of measure from the Conversation Design Evals list. Measures from the records are calculated from what the app records (no coding needed): what happened. Judged measures come from coding with the Bot reply quality and Conversation outcomes sets: how good it was. Each value shows what it is based on: percentages show the count and the number it is out of; other values show the mean, the median in brackets, and n.")),
    h("div", { class: "card" },
      h("div", { class: "table-wrap" }, h("table", { class: "results-table" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Measure"), groups.map((g) => h("th", { scope: "col", class: "num-cell" }, g.label, h("span", { class: "n block" }, plural(g.n, "interaction")))))),
        h("tbody", {},
          section("From the records", "what happened"),
          data.measures.map(row),
          section("Judged (coded)", judgedNote ? `how good it was; ${judgedNote}` : "how good it was"),
          judgedRows,
          section(chosenQ ? `Questionnaire: ${chosenQ.title}${chosenQ.deleted ? " (deleted)" : ""}` : "Questionnaires", data.questionnairesReturned ? `what people said afterwards; answered in ${plural(data.questionnairesReturned, "conversation")}` : "what people said afterwards"),
          !data.questionnaires.length
            ? [h("tr", {}, h("td", { colspan: groups.length + 1, class: "small muted" },
                "No questionnaires yet. Put one together under ", h("a", { href: `#/p/${projectId}/questionnaires` }, "Questionnaires"), "; real users answer it after the chat, and simulated users can answer it in character."))]
            : !data.questionnairesReturned
              ? [h("tr", {}, h("td", { colspan: groups.length + 1, class: "small muted" }, "Nobody has answered this questionnaire yet (in these interactions)."))]
              : data.questionnaire.map(row))))),
    h("div", { class: "card" }, h("h2", {}, "How each measure is calculated"),
      h("h3", {}, "From the records"), h("dl", { class: "measure-defs" }, defs(data.measures)),
      h("h3", {}, "Judged (coded)"), h("dl", { class: "measure-defs" }, defs(data.judged)),
      data.questionnaire.length ? [h("h3", {}, chosenQ ? `Questionnaire: ${chosenQ.title}` : "Questionnaires"), h("dl", { class: "measure-defs" }, defs(data.questionnaire))] : null));
}

// ---------- coded results ----------

// How often each code and category was applied: counts and percentages, for you and the
// AI side by side, or compared across groups (persona, bot version, type…).
async function codesPage(body, projectId) {
  const params = query();
  const { sets } = await api("GET", `/api/projects/${projectId}/code-sets`);
  if (!sets.length) {
    fill(body, subtabs(projectId, "codes"), noCodingYet(projectId));
    return;
  }
  const set = sets.find((s) => s.id === params.get("set")) ?? sets.find((s) => s.humanUnits || s.aiUnits) ?? sets[0];
  const level = set.levels?.includes(params.get("level")) ? params.get("level") : set.appliesTo;
  const by = params.get("by") ?? "";
  const coder = ["human", "ai", "both"].includes(params.get("coder")) ? params.get("coder") : by ? "human" : "both";
  const kind = params.get("kind") ?? "";
  const usedOnly = params.get("used") === "1";
  const state = { set: set.id, level: set.levels?.length > 1 ? level : "", by, coder, kind, used: usedOnly ? "1" : "" };
  const nav = (changes) => go(projectId, "codes", new URLSearchParams(Object.entries({ ...state, ...changes })));
  const data = await api("GET", `/api/code-sets/${set.id}/by-group?${new URLSearchParams([["level", level], ["by", by], ["coder", coder], ["kind", kind]].filter(([, v]) => v))}`);
  const groups = data.groups;
  const codesByKey = Object.fromEntries(set.codes.map((c) => [c.key, c]));
  const findLink = (code, value) => `#/p/${projectId}/results/find?${new URLSearchParams([["set", set.id], ["code", code], ["value", value], ["kind", kind], ["coder", coder === "human" || coder === "ai" ? coder : ""]].filter(([, v]) => v))}`;
  const unitWord = UNIT_SHORT[level];

  const cards = data.codes.map((r) => {
    const code = codesByKey[r.key];
    const depth = (row) => (row.parent ? 1 + depth(r.rows.find((x) => x.value === row.parent) ?? {}) : 0);
    const shown = usedOnly ? r.rows.filter((row) => groups.some((g) => row.cells[g.key].count)) : r.rows;
    const head = h("tr", {}, h("th", { scope: "col" }, "Category"), groups.map((g) => h("th", { scope: "col", class: "num-cell" }, g.label, h("span", { class: "n block" }, `${r.coded[g.key] ?? 0} coded`))));
    const rows = shown.map((row) => h("tr", { class: `level-${depth(row)}${row.superior ? " superior" : ""}` },
      h("th", { scope: "row" }, h("a", { href: findLink(r.key, row.value), title: "Find these units and read them" }, row.label), row.superior ? h("span", { class: "muted small" }, " (total)") : null),
      groups.map((g) => {
        const c = row.cells[g.key];
        return shareCell(c.share, h("span", {}, h("strong", {}, String(c.count)), h("span", { class: "n" }, ` ${pct(c.share)}`)), `${row.label}, ${g.label}: ${c.count} of ${r.coded[g.key] ?? 0} coded ${unitWord}`);
      })));
    const meanRow = r.means ? h("tr", { class: "mean-row" }, h("th", { scope: "row" }, "Mean"), groups.map((g) => h("td", { class: "num-cell" }, h("strong", {}, num(r.means[g.key]))))) : null;
    const total = groups.reduce((n, g) => n + (r.coded[g.key] ?? 0), 0);
    return h("div", { class: "card" },
      h("div", { class: "row" }, h("h3", { style: "margin:0" }, r.name), h("span", { class: "spacer" }),
        h("span", { class: "small muted" }, code?.type === "multi" ? "Several categories per unit: a column can add up to more than 100%." : "")),
      !total ? h("p", { class: "small muted" }, "Not coded yet.")
        : shown.length || meanRow
          ? h("div", { class: "table-wrap" }, h("table", { class: "results-table coded" }, h("thead", {}, head), h("tbody", {}, rows, meanRow)))
          : h("p", { class: "small muted" }, usedOnly ? "No category applied." : "Numbers are summarised as a mean only."));
  });

  const both = coder === "both";
  const coderSel = field("rc-coder", "Whose coding", select("rc-coder", [["both", "Mine and the AI's, side by side"], ...CODERS], coder, (v) => nav({ coder: v, by: v === "both" ? "" : by })));
  const bySel = field("rc-by", "Compare by", select("rc-by", GROUPINGS, both ? "" : by, (v) => nav({ by: v, coder: v && coder === "both" ? "human" : coder })));
  const levelSel = set.levels?.length > 1 ? field("rc-level", "Units", select("rc-level", set.levels.map((l) => [l, UNIT_SHORT[l]]), level, (v) => nav({ level: v }))) : null;
  const coded = (key) => groups.find((g) => g.key === key)?.coded ?? 0;
  const summary = both
    ? `${data.unitsInScope} ${unitWord} · you have coded ${coded("human")} · the AI has coded ${coded("ai")}`
    : `${data.unitsInScope} ${unitWord} · ${groups[0]?.coded ?? 0} coded`;
  const anyCoded = groups.some((g) => g.coded);
  fill(body, subtabs(projectId, "codes"),
    h("div", { class: "card" },
      h("div", { class: "grid-2" },
        field("rc-set", "Code set", select("rc-set", sets.map((s) => [s.id, s.name]), set.id, (v) => nav({ set: v, level: "" }))),
        levelSel ?? field("rc-kind", "Interactions", select("rc-kind", TYPES, kind, (v) => nav({ kind: v })))),
      h("div", { class: "grid-2" }, coderSel, bySel),
      levelSel ? h("div", { class: "grid-2" }, field("rc-kind", "Interactions", select("rc-kind", TYPES, kind, (v) => nav({ kind: v }))), h("div")) : null,
      h("p", {}, h("strong", {}, summary)),
      h("div", { class: "row" },
        h("p", { class: "small muted", style: "margin:0; flex:1" }, `For each code: how many coded ${unitWord} have each category, and the percentage of the ${unitWord} coded with that code. ${both ? "Your coding and the AI's are shown side by side; choose “Compare by” to compare groups instead." : coder === "ai" ? "Only the AI's coding is counted." : "Only your coding is counted."} A superior category's total includes its subordinate categories. Click a category to read those units.`),
        h("label", { class: "check small used-only" }, h("input", { type: "checkbox", checked: usedOnly, onchange: (e) => nav({ used: e.target.checked ? "1" : "" }) }), " Only show categories that were used"))),
    anyCoded ? cards : h("div", { class: "card empty" },
      h("p", {}, `Nothing in “${set.name}” has been coded yet${kind ? " in these interactions" : ""}.`),
      h("div", { class: "row" },
        h("a", { class: "button", href: `#/p/${projectId}/coding/hand/${set.id}` }, "Code by hand"),
        h("a", { class: "button", href: `#/p/${projectId}/coding/ai/${set.id}` }, "AI coding"))));
}

// ---------- find & read ----------

function highlight(text, needle) {
  if (!needle) return text;
  const out = [];
  const lower = text.toLowerCase();
  const n = needle.toLowerCase();
  let i = 0;
  for (let j = lower.indexOf(n); j >= 0 && out.length < 200; j = lower.indexOf(n, i)) {
    out.push(text.slice(i, j), h("mark", {}, text.slice(j, j + n.length)));
    i = j + n.length;
  }
  out.push(text.slice(i));
  return out;
}

// With a code filter, the matching code shows first and the unit's other codes fold away.
function hitCodes(blocks, code) {
  if (!code) return h("div", { class: "applied-codes hit-codes" }, blocks.map((b) => b.node));
  const main = blocks.find((b) => b.matched);
  const lis = main ? [...main.node.querySelectorAll("li")] : [];
  const matchLis = lis.filter((li) => li.classList.contains("is-match"));
  const rest = lis.filter((li) => !li.classList.contains("is-match"));
  const others = blocks.filter((b) => !b.matched).map((b) => b.node);
  const otherCount = rest.length + others.reduce((n, b) => n + b.querySelectorAll("li").length, 0);
  return h("div", { class: "applied-codes hit-codes" },
    matchLis.length ? h("ul", {}, matchLis) : null,
    otherCount ? h("details", {}, h("summary", {}, `Other codes (${otherCount})`), rest.length ? h("ul", {}, rest) : null, others) : null);
}

async function findPage(body, projectId) {
  const params = query();
  const { sets } = await api("GET", `/api/projects/${projectId}/code-sets`);
  const text = params.get("q") ?? "";
  const set = sets.find((s) => s.id === params.get("set")) ?? null;
  const code = set?.codes.find((c) => c.key === params.get("code")) ?? null;
  const value = params.get("value") ?? "";
  const coder = params.get("coder") ?? "";
  const kind = params.get("kind") ?? "";

  const qInput = h("input", { id: "fr-q", type: "search", value: text, placeholder: "Words in a message, e.g. refund" });
  const setSel = h("select", { id: "fr-set" }, h("option", { value: "" }, "No code filter"), sets.map((s) => h("option", { value: s.id, selected: s.id === set?.id }, s.name)));
  const codeSel = h("select", { id: "fr-code" });
  const valueSel = h("select", { id: "fr-value" });
  const coderSel = select("fr-coder", [["", "You or the AI"], ["human", "You"], ["ai", "The AI"]], coder, () => {});
  const kindSel = select("fr-kind", TYPES, kind, () => {});
  const drawCodes = () => {
    const s = sets.find((x) => x.id === setSel.value);
    fill(codeSel, s ? s.codes.filter((c) => c.type !== "comment" && c.type !== "number").map((c) => h("option", { value: c.key, selected: c.key === code?.key }, c.name)) : h("option", { value: "" }, "–"));
    codeSel.disabled = !s;
    drawValues();
  };
  const drawValues = () => {
    const s = sets.find((x) => x.id === setSel.value);
    const c = s?.codes.find((x) => x.key === codeSel.value);
    let opts = [];
    if (c?.options) {
      const depth = (o) => (o.parent ? 1 + depth(c.options.find((x) => x.value === o.parent) ?? {}) : 0);
      opts = c.options.map((o) => [o.value, `${"   ".repeat(depth(o))}${o.label}`]);
    } else if (c?.type === "yes_no") opts = [["true", "Yes"], ["false", "No"]];
    else if (c?.type === "scale") opts = Array.from({ length: c.scale.max - c.scale.min + 1 }, (_, i) => [String(c.scale.min + i), String(c.scale.min + i)]);
    fill(valueSel, h("option", { value: "" }, c ? "Any (coded at all)" : "–"), opts.map(([v, l]) => h("option", { value: v, selected: v === value && c?.key === code?.key }, l)));
    valueSel.disabled = !c;
  };
  setSel.addEventListener("change", drawCodes);
  codeSel.addEventListener("change", drawValues);
  drawCodes();

  const form = h("form", { class: "card", onsubmit: (e) => {
    e.preventDefault();
    go(projectId, "find", new URLSearchParams([["q", qInput.value.trim()], ["set", setSel.value], ["code", setSel.value ? codeSel.value : ""], ["value", setSel.value ? valueSel.value : ""], ["coder", setSel.value ? coderSel.value : ""], ["kind", kindSel.value]]));
  } },
    h("div", { class: "grid-2" }, field("fr-q", "Search", qInput), field("fr-kind", "Interactions", kindSel)),
    h("div", { class: "grid-4 find-codes" }, field("fr-set", "Coded with", setSel), field("fr-code", "Code", codeSel), field("fr-value", "Category", valueSel), field("fr-coder", "Coded by", coderSel)),
    h("div", { class: "row" }, h("button", { class: "primary", type: "submit" }, "Find"), h("span", { class: "small muted" }, "Search words, choose a code, or both. A superior category also finds the units coded with its subordinate categories.")));

  if (!text && !code) {
    fill(body, subtabs(projectId, "find"), form, h("p", { class: "muted" }, "Find messages by their words, or units by how they were coded, and read them with their codes, the AI's reasons and your notes side by side."));
    return;
  }
  const data = await api("GET", `/api/projects/${projectId}/find?${new URLSearchParams([["q", text], ["setId", set?.id ?? ""], ["code", code?.key ?? ""], ["value", value], ["coder", coder], ["kind", kind]].filter(([, v]) => v))}`);
  const setsById = Object.fromEntries(data.sets.map((s) => [s.id, s]));
  const hitCards = data.hits.map((hit) => {
    // Codes on this unit, per set and code, with "you & AI" when both agree.
    const bySet = {};
    for (const a of hit.codes) ((bySet[a.setId] ??= {})[a.codeKey] ??= {})[a.coder] = a;
    const codeBlocks = Object.entries(bySet).map(([sid, codes]) => {
      const s = setsById[sid];
      if (!s) return null;
      const ordered = s.codes.filter((c) => codes[c.key]);
      const isMatch = (c) => code && sid === set?.id && c.key === code.key;
      const items = [...ordered.filter(isMatch), ...ordered.filter((c) => !isMatch(c))].flatMap((c) => {
        const { human, ai } = codes[c.key];
        const line = (a, who) => h("li", { class: code && c.key === code.key && sid === set?.id ? "is-match" : "" },
          h("span", { class: "code-name" }, c.name), ": ", h("strong", {}, formatValue(c, a.value)), " ", h("span", { class: `who ${who === "AI" ? "w-ai" : "w-you"}` }, who),
          a.highlights?.length ? h("div", { class: "code-evidence" }, `Highlighted: ${a.highlights.map((x) => `“${x.text}”`).join(" · ")}`) : null,
          a.note ? h("div", { class: "code-note-text" }, who === "AI" ? `AI's reason: ${a.note}` : `Your note: ${a.note}`) : null,
          who === "you & AI" && ai?.note ? h("div", { class: "code-note-text" }, `AI's reason: ${ai.note}`) : null);
        if (human && ai && JSON.stringify(human.value) === JSON.stringify(ai.value)) return [line(human, "you & AI")];
        return [human && line(human, "you"), ai && line(ai, "AI")].filter(Boolean);
      });
      return items.length ? { matched: Boolean(code && sid === set?.id), node: h("div", { class: "applied-set" }, h("div", { class: "applied-set-name" }, s.name), h("ul", {}, items)) } : null;
    }).filter(Boolean);
    const c = hit.conversation;
    // Your highlighted evidence for the code searched for, marked in the text.
    const evidence = code ? hit.codes.filter((a) => a.setId === set?.id && a.codeKey === code.key).flatMap((a) => a.highlights ?? []) : [];
    const who = hit.unitType === "conversation" ? "Whole conversation" : hit.role === "user" ? (c.personaName ? `User (${c.personaName})` : "User") : "Bot";
    return h("article", { class: "card hit" },
      h("div", { class: "row hit-head" },
        h("a", { href: `#/p/${projectId}/interactions/${hit.conversationId}` }, c.title || "(untitled)"),
        h("span", { class: "badge" }, TYPE_LABEL[c.kind] ?? c.kind),
        c.versionNo ? h("span", { class: "small muted" }, `Bot v${c.versionNo}`) : null,
        h("span", { class: "small muted" }, when(c.createdAt)),
        h("span", { class: "spacer" }),
        h("a", { class: "small", href: `#/p/${projectId}/interactions/${hit.conversationId}/script` }, "Table read")),
      hit.previous ? h("div", { class: "hit-prev" }, h("span", { class: "hit-who" }, hit.previous.role === "user" ? "User" : "Bot"), h("span", {}, hit.previous.text.length > 400 ? `${hit.previous.text.slice(0, 400)}…` : hit.previous.text)) : null,
      (() => {
        const span = h("span", {}, hit.unitType === "conversation" ? (c.title || "") : highlight(hit.text, text));
        for (const x of evidence) if (x.messageId === hit.unitId) markText(span, x.text, code.name);
        return h("div", { class: `hit-text ${hit.role === "user" ? "is-user" : ""}` }, h("span", { class: "hit-who" }, who), span);
      })(),
      codeBlocks.length ? hitCodes(codeBlocks, code) : h("p", { class: "small muted" }, "Not coded."));
  });
  const what = [text && `containing “${text}”`, code && `coded ${code.name}${value ? `: ${formatValue({ ...code, type: code.type === "multi" ? "category" : code.type }, code.type === "yes_no" ? value === "true" : value)}` : ""}${coder ? ` by ${coder === "ai" ? "the AI" : "you"}` : ""}`].filter(Boolean).join(", ");
  fill(body, subtabs(projectId, "find"), form,
    h("p", {}, h("strong", {}, plural(data.total, "result")), ` ${what}${kind ? ` in ${TYPE_LABEL[kind]?.toLowerCase()}` : ""}${data.limited ? " (showing the first 200)" : ""}.`),
    data.hits.length ? h("div", { class: "hit-list" }, hitCards) : h("div", { class: "card empty" }, "Nothing found."));
}

// ---------- export ----------

async function exportPage(body, projectId) {
  const params = query();
  const [{ sets }, { questionnaires }, { personas }, { versions }, { runs }] = await Promise.all([
    api("GET", `/api/projects/${projectId}/code-sets`),
    api("GET", `/api/projects/${projectId}/questionnaires`),
    api("GET", `/api/projects/${projectId}/personas`),
    api("GET", `/api/projects/${projectId}/bot`),
    api("GET", `/api/projects/${projectId}/runs`),
  ]);
  const filters = Object.fromEntries(["kind", "personaId", "versionId", "runId", "questionnaireId"].map((k) => [k, params.get(k) ?? ""]));
  const nav = (changes) => go(projectId, "export", new URLSearchParams(Object.entries({ ...filters, ...changes })));
  const qs = (extra = {}) => new URLSearchParams(Object.entries({ ...filters, ...extra }).filter(([, v]) => v)).toString();
  const link = (path, extra, label, cls = "button") => h("a", { class: cls, href: `${path}${qs(extra) ? `?${qs(extra)}` : ""}`, download: "" }, label);
  const filterSel = (key, label, options) => field(`ex-${key}`, label, select(`ex-${key}`, [["", "All"], ...options], filters[key], (v) => nav({ [key]: v })));

  const level = h("select", { id: "ex-level" },
    [["conversations", "Conversations (one row each)"], ["messages", "Messages (one row each)"], ["codes", "Codes applied (one row per code)"], ["questionnaire", "Questionnaire answers"], ["codebook", "Codebook"]].map(([v, l]) => h("option", { value: v }, l)));
  const csvLink = h("a", { class: "button", download: "" }, "Download CSV");
  const setCsv = () => { csvLink.href = `/api/projects/${projectId}/export?${qs({ format: "csv", level: level.value })}`; };
  level.addEventListener("change", setCsv);
  setCsv();

  const setRows = sets.map((s) => h("tr", {},
    h("td", {}, h("strong", {}, s.name), h("div", { class: "small muted" }, `${plural(s.codes.length, "code")}`)),
    h("td", {}, h("div", { class: "row export-links" },
      link(`/api/code-sets/${s.id}/export`, { format: "workbench", kind: "", personaId: "", versionId: "", runId: "", questionnaireId: "" }, "Workbench file (.json)", "link-button"),
      link(`/api/code-sets/${s.id}/export`, { format: "qdc", kind: "", personaId: "", versionId: "", runId: "", questionnaireId: "" }, "REFI-QDA codebook (.qdc)", "link-button"),
      link(`/api/code-sets/${s.id}/export`, { format: "xlsx", kind: "", personaId: "", versionId: "", runId: "", questionnaireId: "" }, "Spreadsheet (.xlsx)", "link-button")))));

  fill(body, subtabs(projectId, "export"),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Which interactions"),
      h("div", { class: "grid-4 filters" },
        filterSel("kind", "Type", TYPES.slice(1)),
        filterSel("personaId", "Persona", personas.map((p) => [p.id, p.name])),
        filterSel("versionId", "Bot version", versions.map((v) => [v.id, `v${v.versionNo}${v.label ? ` – ${v.label}` : ""}`])),
        filterSel("runId", "Run", runs.map((r) => [r.id, r.label]))),
      h("div", { class: "grid-4" }, filterSel("questionnaireId", "Questionnaire answered", questionnaires.map((q) => [q.id, q.title]))),
      h("p", { class: "small muted" }, "The filters apply to the spreadsheets and the NVivo package. Code sets are exported whole.")),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Spreadsheets: Excel or CSV"),
      h("p", { class: "muted" }, "The Excel workbook has a sheet for each level, ready for SPSS, R, Stata or Excel:"),
      h("ul", { class: "small export-list" },
        h("li", {}, h("strong", {}, "Conversations: "), "one row per conversation: type, persona, bot version, run, scenario, how it ended, message counts, satisfaction, perceived rapport, questionnaire scores, and your and the AI's codes for whole conversations."),
        h("li", {}, h("strong", {}, "Messages: "), "one row per message: speaker, text, no-answer replies, response time, and your and the AI's codes for that message, as columns."),
        h("li", {}, h("strong", {}, "Codes: "), "one row per code applied: value (with superior categories), coder, your note or the AI's reason, highlighted passages, code version."),
        h("li", {}, h("strong", {}, "Questionnaires: "), "a sheet per questionnaire, one row per conversation and one column per question, with the scores."),
        h("li", {}, h("strong", {}, "Codebook "), "and an ", h("strong", {}, "About"), " sheet explaining the columns.")),
      h("div", { class: "row export-links" }, link(`/api/projects/${projectId}/export`, { format: "xlsx" }, "Download Excel workbook", "button primary")),
      h("div", { class: "row export-links", style: "margin-top:0.8rem" },
        h("label", { for: "ex-level", class: "small" }, "Or one sheet as CSV:"), level, csvLink)),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "NVivo package"),
      h("p", { class: "muted" }, "A zip file to bring the conversations into NVivo (or another qualitative analysis program):"),
      h("ul", { class: "small export-list" },
        h("li", {}, "one text document per conversation, each turn a paragraph starting with “User:” or “Chatbot:” (so NVivo can autocode by speaker);"),
        h("li", {}, "a classification sheet with each conversation's attributes (type, persona, bot version, outcome, satisfaction, scores…), matched to the documents by name;"),
        h("li", {}, "your code sets as a codebook in the REFI-QDA standard (codebook.qdc), which NVivo, ATLAS.ti and MAXQDA can import, with superior and subordinate categories;"),
        h("li", {}, "a step-by-step guide (GUIDE.txt).")),
      h("p", { class: "small muted" }, "The coding done in the Workbench cannot be imported into NVivo; it is in the Excel workbook (Codes sheet)."),
      h("div", { class: "row export-links" }, link(`/api/projects/${projectId}/export/nvivo`, {}, "Download NVivo package (.zip)", "button primary"))),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Code sets"),
      h("p", { class: "muted" }, "Share a codebook: the Workbench file can be imported into another project or by a colleague (Coding → Codebook → Import a code set file); the REFI-QDA codebook opens in NVivo, ATLAS.ti and MAXQDA; the spreadsheet is a readable codebook, e.g. for an appendix."),
      sets.length
        ? h("div", { class: "table-wrap" }, h("table", {}, h("tbody", {}, setRows)))
        : h("p", { class: "small muted" }, "No code sets in this project yet.")),
    h("p", { class: "small muted" }, "Very large projects may be too big to export in one go (the server sends at most about 6 MB); use the filters to export in parts."));
}
