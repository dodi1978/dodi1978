// Stage 6: exports. Spreadsheets (an Excel workbook, or CSV of one sheet) at the level of
// conversations, messages, codes applied and questionnaire answers, plus the codebook;
// an NVivo package (one text document per conversation, a classification sheet, the code
// sets as a REFI-QDA codebook and a step-by-step guide); and code sets as files to share
// (a Workbench file others can import, a REFI-QDA codebook, a readable spreadsheet).

import { randomUUID } from "node:crypto";
import writeExcelFile from "write-excel-file/node";
import { zipSync, strToU8 } from "fflate";
import { UNIT_TYPES, CODE_TYPES, sanitiseCode } from "./codebooks.js";
import { INSTRUMENTS, normaliseRecord } from "./questionnaires.js";
import { KIND_LABELS, kindOf } from "./results.js";
import { DEFAULT_MODEL } from "./pricing.js";
import { frameworkOf } from "./framework.js";
import { DEFAULT_BOT } from "./rag.js";

const CODE_SET_FORMAT = "conversation-design-workbench/code-set";

// ---------- helpers ----------

export const slug = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").slice(0, 50) || "export";
export const today = () => new Date().toISOString().slice(0, 10);

export function download(body, fileName, type) {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${fileName.replace(/[^\w.\- ]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "cache-control": "no-store",
    },
  });
}

// A table: { name, columns: [{ key, header, note? }], rows: [{ key: value }] }.
export function toCsv(table) {
  const cell = (v) => {
    if (v === null || v === undefined) return "";
    const s = v instanceof Date ? v.toISOString() : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [table.columns.map((c) => cell(c.header)).join(","), ...table.rows.map((r) => table.columns.map((c) => cell(r[c.key])).join(","))];
  // A byte-order mark so Excel opens the UTF-8 file with the right characters.
  return `﻿${lines.join("\r\n")}\r\n`;
}

function sheetData(table) {
  const head = table.columns.map((c) => ({ value: c.header, fontWeight: "bold", wrap: true }));
  const rows = table.rows.map((r) => table.columns.map((c) => {
    const v = r[c.key];
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return { value: v, type: Number };
    if (v instanceof Date) return { value: v, type: Date, format: "yyyy-mm-dd hh:mm" };
    return { value: String(v).slice(0, 32000), type: String };
  }));
  return [head, ...rows];
}

function sheetName(name, used) {
  let base = String(name).replace(/[[\]:*?/\\]/g, " ").slice(0, 31).trim() || "Sheet";
  let n = 2;
  let out = base;
  while (used.has(out.toLowerCase())) out = `${base.slice(0, 27)} (${n++})`;
  used.add(out.toLowerCase());
  return out;
}

export async function workbook(tables) {
  const used = new Set();
  return Buffer.from(await writeExcelFile(tables.map((t) => ({
    data: sheetData(t),
    sheet: sheetName(t.name, used),
    columns: t.columns.map((c) => ({ width: c.width ?? 18 })),
    stickyRowsCount: 1,
  }))).toBuffer());
}

const xml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A category value as its labels, with the superior categories ("Direct › 1 Mood derivable").
function optionPath(code, value) {
  const labels = [];
  let o = code.options?.find((x) => x.value === value);
  for (let i = 0; o && i < 5; i++) {
    labels.unshift(o.label);
    o = o.parent ? code.options.find((x) => x.value === o.parent) : null;
  }
  return labels.length ? labels.join(" › ") : String(value);
}
export function valueLabel(code, value) {
  if (value === null || value === undefined) return "";
  if (code.type === "yes_no") return value ? "Yes" : "No";
  if (code.type === "category") return optionPath(code, value);
  if (code.type === "multi") return Array.isArray(value) ? value.map((v) => optionPath(code, v)).join("; ") : String(value);
  return value;
}
const answerLabel = (v) => (v === true ? "Yes" : v === false ? "No" : Array.isArray(v) ? v.join("; ") : v);
const toNumber = (v) => (typeof v === "number" ? v : v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : v);

// Markdown as plain text (for documents and spreadsheet cells meant for reading).
function plain(md) {
  return String(md ?? "")
    .replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ").trim();
}

const OUTCOMES = { goal_met: "goal met", gave_up: "gave up", asked_for_human: "asked for a human", max_turns: "turn limit", answered: "answered", finished: "ended by user", other: "ended" };

// ---------- loading what a project's export needs ----------

export async function loadExportData(db, projectId, q = new URLSearchParams()) {
  const params = [projectId];
  const where = ["c.project_id = $1"];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (q.get("kind")) add("COALESCE(c.meta->>'kind', CASE c.source WHEN 'hand-written' THEN 'live' ELSE c.source END) = ?", q.get("kind"));
  if (q.get("personaId")) add("c.persona_id = ?", q.get("personaId"));
  if (q.get("runId")) add("c.run_id = ?", q.get("runId"));
  if (q.get("versionId")) add("c.bot_version_id = ?", q.get("versionId"));
  if (q.get("questionnaireId")) add("c.meta->'questionnaire'->>'questionnaireId' = ?", q.get("questionnaireId"));
  if (q.get("scenario")) add("COALESCE(c.meta->'plan'->>'scenario', '') = ?", q.get("scenario"));
  if (q.get("conversationId")) add("c.id = ?", q.get("conversationId"));
  const convs = await db.query(
    `SELECT c.*, v.version_no, r.label AS run_label FROM conversations c
       LEFT JOIN bot_versions v ON v.id = c.bot_version_id LEFT JOIN runs r ON r.id = c.run_id
      WHERE ${where.join(" AND ")} ORDER BY c.created_at, c.id`,
    params,
  );
  const ids = convs.map((c) => c.id);
  const messages = ids.length ? await db.query("SELECT id, conversation_id, idx, role, text, meta, created_at FROM messages WHERE conversation_id = ANY($1) ORDER BY conversation_id, idx", [ids]) : [];
  const sets = await db.query("SELECT * FROM code_sets WHERE project_id = $1 ORDER BY position, created_at", [projectId]);
  const codeRows = await db.query("SELECT * FROM codes WHERE project_id = $1 ORDER BY position, created_at", [projectId]);
  const codes = codeRows.map((r) => ({ id: r.id, setId: r.set_id, version: r.version, ...r.data }));
  const annotations = ids.length
    ? await db.query("SELECT * FROM annotations WHERE project_id = $1 AND conversation_id = ANY($2) ORDER BY created_at", [projectId, ids])
    : [];
  const questionnaires = await db.query("SELECT * FROM questionnaires WHERE project_id = $1 ORDER BY created_at", [projectId]);
  return { convs, messages, sets, codes, annotations, questionnaires };
}

// ---------- the tables ----------

function codeColumns(sets, codes, levels) {
  const cols = [];
  for (const set of sets) {
    for (const code of codes.filter((c) => c.setId === set.id && levels.includes(c.unit ?? set.applies_to))) {
      for (const coder of ["human", "ai"]) {
        cols.push({ key: `code:${code.id}:${coder}`, header: `${set.name} – ${code.name} (${coder === "human" ? "you" : "AI"})`, codeId: code.id, coder, width: 22 });
      }
    }
  }
  return cols;
}

function codeValuesByUnit(annotations, codes) {
  const byId = Object.fromEntries(codes.map((c) => [c.id, c]));
  const out = {};
  for (const a of annotations) {
    const code = byId[a.code_id];
    if (!code) continue;
    const v = valueLabel(code, a.value);
    (out[a.unit_id] ??= {})[`code:${a.code_id}:${a.coder}`] = code.type === "scale" || code.type === "number" ? toNumber(v) : v;
  }
  return out;
}

const scoreColumns = [
  { key: "q_sus", header: "SUS score" }, { key: "q_umux_lite", header: "UMUX-LITE score" }, { key: "q_bus11", header: "BUS-11 score" },
  ...INSTRUMENTS.bus11.factors.map((f) => ({ key: `q_bus11_${f.key}`, header: `BUS-11: ${f.name}` })),
];

function conversationsTable(data) {
  const { convs, messages, sets, codes, annotations } = data;
  const byConv = {};
  for (const m of messages) (byConv[m.conversation_id] ??= []).push(m);
  const dims = [...new Set(convs.flatMap((c) => Object.keys(c.meta?.rapportPerception ?? {})))];
  const dimNames = Object.fromEntries(convs.flatMap((c) => (c.meta?.framework?.dimensions ?? []).map((d) => [d.key, d.name])));
  const codeCols = codeColumns(sets, codes, ["conversation"]);
  const values = codeValuesByUnit(annotations, codes);
  const columns = [
    { key: "conversation_id", header: "conversation_id", width: 38 },
    { key: "title", header: "title", width: 28 },
    { key: "type", header: "type" },
    { key: "persona", header: "persona" },
    { key: "bot_version", header: "bot_version", width: 10 },
    { key: "run", header: "run", width: 28 },
    { key: "scenario", header: "scenario (planned)" },
    { key: "outcome", header: "outcome" },
    { key: "escalated", header: "asked for a human", width: 10 },
    { key: "abandoned", header: "abandoned", width: 10 },
    { key: "user_messages", header: "user messages", width: 10 },
    { key: "bot_messages", header: "bot messages", width: 10 },
    { key: "no_answer_replies", header: "no-answer replies", width: 10 },
    { key: "rating", header: "satisfaction (1-5)", width: 10 },
    { key: "rating_comment", header: "satisfaction comment", width: 30 },
    ...dims.map((k) => ({ key: `rapport_${k}`, header: `rapport perceived: ${dimNames[k] ?? k} (1-5)` })),
    { key: "questionnaire", header: "questionnaire answered", width: 24 },
    ...scoreColumns,
    ...codeCols,
    { key: "created_at", header: "created", width: 18 },
    { key: "ended_at", header: "ended (real users)", width: 18 },
  ];
  const rows = convs.map((c) => {
    const m = c.meta ?? {};
    const ms = byConv[c.id] ?? [];
    const users = ms.filter((x) => x.role === "user");
    const bots = ms.filter((x) => x.role !== "user");
    const q = normaliseRecord(m.questionnaire);
    const escalated = Boolean(m.escalated || m.outcome === "asked_for_human" || users.some((x) => x.meta?.askedForHuman));
    return {
      conversation_id: c.id, title: c.title, type: KIND_LABELS[kindOf(c)] ?? kindOf(c), persona: m.personaName ?? "", bot_version: c.version_no ?? null, run: c.run_label ?? "",
      scenario: m.plan?.scenario ?? "", outcome: OUTCOMES[m.outcome] ?? m.outcome ?? "",
      escalated: m.outcome || escalated ? (escalated ? "yes" : "no") : "", abandoned: m.outcome ? (m.abandoned || m.outcome === "gave_up" ? "yes" : "no") : "",
      user_messages: users.length, bot_messages: bots.length, no_answer_replies: bots.filter((x) => x.meta?.noAnswer).length,
      rating: m.rating?.score ?? null, rating_comment: m.rating?.comment ?? "",
      ...Object.fromEntries(dims.map((k) => [`rapport_${k}`, m.rapportPerception?.[k]?.score ?? null])),
      questionnaire: q?.title ?? "",
      q_sus: q?.scores?.sus?.score ?? null, q_umux_lite: q?.scores?.umux_lite?.score ?? null, q_bus11: q?.scores?.bus11?.score ?? null,
      ...Object.fromEntries(INSTRUMENTS.bus11.factors.map((f) => [`q_bus11_${f.key}`, q?.scores?.bus11?.factors?.[f.key] ?? null])),
      ...(values[c.id] ?? {}),
      created_at: new Date(c.created_at), ended_at: m.endedAt ? new Date(m.endedAt) : null,
    };
  });
  return { name: "Conversations", columns, rows };
}

function messagesTable(data) {
  const { convs, messages, sets, codes, annotations } = data;
  const convById = Object.fromEntries(convs.map((c) => [c.id, c]));
  const codeCols = codeColumns(sets, codes, ["user", "bot", "pair"]);
  const values = codeValuesByUnit(annotations, codes);
  const columns = [
    { key: "conversation_id", header: "conversation_id", width: 38 },
    { key: "conversation", header: "conversation", width: 24 },
    { key: "type", header: "type" },
    { key: "persona", header: "persona" },
    { key: "bot_version", header: "bot_version", width: 10 },
    { key: "message_no", header: "message no.", width: 10 },
    { key: "speaker", header: "speaker", width: 10 },
    { key: "text", header: "text", width: 60 },
    { key: "no_answer", header: "no-answer reply", width: 10 },
    { key: "response_s", header: "response time (s)", width: 10 },
    { key: "search", header: "search", width: 10 },
    { key: "planned_event", header: "planned event (simulation)", width: 16 },
    { key: "message_id", header: "message_id", width: 38 },
    ...codeCols,
    { key: "created_at", header: "sent", width: 18 },
  ];
  const rows = messages.map((m) => {
    const c = convById[m.conversation_id] ?? {};
    const bot = m.role !== "user";
    return {
      conversation_id: m.conversation_id, conversation: c.title ?? "", type: KIND_LABELS[kindOf(c)] ?? "", persona: c.meta?.personaName ?? "", bot_version: c.version_no ?? null,
      message_no: m.idx + 1, speaker: bot ? "bot" : "user", text: m.text,
      no_answer: bot && typeof m.meta?.noAnswer === "boolean" ? (m.meta.noAnswer ? "yes" : "no") : "",
      response_s: bot && typeof m.meta?.latencyMs === "number" ? Math.round(m.meta.latencyMs / 100) / 10 : null,
      search: bot ? m.meta?.searchMode ?? "" : "",
      planned_event: m.meta?.misunderstanding ? "misreads a reply" : m.meta?.askedForHuman ? "asks for a human" : "",
      message_id: m.id,
      ...(values[m.id] ?? {}),
      created_at: new Date(m.created_at),
    };
  });
  return { name: "Messages", columns, rows };
}

function codesTable(data) {
  const { convs, messages, sets, codes, annotations } = data;
  const convById = Object.fromEntries(convs.map((c) => [c.id, c]));
  const msgById = Object.fromEntries(messages.map((m) => [m.id, m]));
  const codeById = Object.fromEntries(codes.map((c) => [c.id, c]));
  const setById = Object.fromEntries(sets.map((s) => [s.id, s]));
  const columns = [
    { key: "code_set", header: "code set", width: 24 },
    { key: "code", header: "code", width: 24 },
    { key: "code_key", header: "code key", width: 16 },
    { key: "code_version", header: "code version", width: 8 },
    { key: "coder", header: "coder", width: 8 },
    { key: "value", header: "value", width: 30 },
    { key: "value_raw", header: "value (as stored)", width: 20 },
    { key: "note", header: "your note / AI's reason", width: 40 },
    { key: "highlights", header: "highlighted passages", width: 40 },
    { key: "example", header: "example for the AI", width: 8 },
    { key: "unit", header: "unit", width: 14 },
    { key: "unit_text", header: "unit text", width: 50 },
    { key: "conversation_id", header: "conversation_id", width: 38 },
    { key: "conversation", header: "conversation", width: 24 },
    { key: "type", header: "type" },
    { key: "persona", header: "persona" },
    { key: "bot_version", header: "bot_version", width: 10 },
    { key: "message_no", header: "message no.", width: 10 },
    { key: "unit_id", header: "unit_id", width: 38 },
    { key: "ai_model", header: "AI model", width: 16 },
    { key: "coded_at", header: "coded", width: 18 },
  ];
  const rows = annotations.map((a) => {
    const code = codeById[a.code_id] ?? { name: "?", type: "comment" };
    const c = convById[a.conversation_id] ?? {};
    const msg = msgById[a.unit_id];
    return {
      code_set: setById[a.set_id]?.name ?? "", code: code.name, code_key: code.key, code_version: a.code_version,
      coder: a.coder === "human" ? "you" : "AI", value: valueLabel(code, a.value),
      value_raw: Array.isArray(a.value) ? a.value.join("; ") : typeof a.value === "boolean" ? String(a.value) : a.value,
      note: a.explanation ?? "", highlights: (a.highlights ?? []).map((x) => x.text).join(" | "), example: a.coder === "human" && a.is_example ? "yes" : "",
      unit: UNIT_TYPES[a.unit_type] ?? a.unit_type, unit_text: msg ? msg.text : a.unit_type === "conversation" ? "(whole conversation)" : "",
      conversation_id: a.conversation_id, conversation: c.title ?? "", type: KIND_LABELS[kindOf(c)] ?? "", persona: c.meta?.personaName ?? "", bot_version: c.version_no ?? null,
      message_no: msg ? msg.idx + 1 : null, unit_id: a.unit_id, ai_model: a.coder === "ai" ? a.model ?? "" : "", coded_at: new Date(a.updated_at ?? a.created_at),
    };
  });
  return { name: "Codes", columns, rows };
}

// One table per questionnaire answered: a row per conversation, a column per question.
function questionnaireTables(data) {
  const { convs, questionnaires } = data;
  const groups = new Map();
  for (const c of convs) {
    const r = normaliseRecord(c.meta?.questionnaire);
    if (!r) continue;
    const key = r.questionnaireId ?? r.title;
    if (!groups.has(key)) groups.set(key, { id: r.questionnaireId, title: r.title, records: [] });
    groups.get(key).records.push({ c, r });
  }
  const tables = [];
  for (const g of groups.values()) {
    const saved = questionnaires.find((q) => q.id === g.id);
    // Questions: the current version first, then any asked earlier and since removed.
    const seen = new Map();
    for (const q of [...(saved?.data?.questions ?? []), ...g.records.flatMap((x) => x.r.questions ?? [])]) if (!seen.has(q.id)) seen.set(q.id, q);
    const questions = [...seen.values()];
    const scores = [...new Set(g.records.flatMap((x) => Object.keys(x.r.scores ?? {})))];
    const columns = [
      { key: "conversation_id", header: "conversation_id", width: 38 },
      { key: "conversation", header: "conversation", width: 24 },
      { key: "type", header: "type" },
      { key: "persona", header: "persona" },
      { key: "bot_version", header: "bot_version", width: 10 },
      { key: "answered_by", header: "answered by", width: 12 },
      ...scores.flatMap((k) => [
        { key: `score_${k}`, header: `${INSTRUMENTS[k]?.name.split(" (")[0] ?? k} score` },
        ...(k === "bus11" ? INSTRUMENTS.bus11.factors.map((f) => ({ key: `score_bus11_${f.key}`, header: `BUS-11: ${f.name}` })) : []),
      ]),
      ...questions.map((q) => ({ key: `a_${q.id}`, header: `${q.id}: ${q.text}`, width: 22 })),
      { key: "answered_at", header: "answered", width: 18 },
    ];
    const rows = g.records.map(({ c, r }) => ({
      conversation_id: c.id, conversation: c.title, type: KIND_LABELS[kindOf(c)] ?? "", persona: c.meta?.personaName ?? "", bot_version: c.version_no ?? null,
      answered_by: r.by === "simulated" ? "simulated user" : "participant",
      ...Object.fromEntries(scores.map((k) => [`score_${k}`, r.scores?.[k]?.score ?? null])),
      ...Object.fromEntries(INSTRUMENTS.bus11.factors.map((f) => [`score_bus11_${f.key}`, r.scores?.bus11?.factors?.[f.key] ?? null])),
      ...Object.fromEntries(questions.map((q) => [`a_${q.id}`, answerLabel(r.answers?.[q.id])])),
      answered_at: r.at ? new Date(r.at) : null,
    }));
    tables.push({ name: `Q – ${g.title}`, title: g.title, columns, rows });
  }
  return tables;
}

// The codebook: a row per code, and a row per category under it.
function codebookTable(sets, codes) {
  const columns = [
    { key: "set", header: "code set", width: 24 },
    { key: "applies_to", header: "applies to", width: 18 },
    { key: "code", header: "code", width: 24 },
    { key: "key", header: "key", width: 16 },
    { key: "type", header: "result type", width: 14 },
    { key: "unit", header: "coded on", width: 16 },
    { key: "definition", header: "definition", width: 50 },
    { key: "category", header: "category", width: 26 },
    { key: "category_value", header: "category value", width: 18 },
    { key: "superior", header: "superior category", width: 22 },
    { key: "category_definition", header: "category definition", width: 50 },
    { key: "scale", header: "scale", width: 20 },
    { key: "condition", header: "applies only when", width: 30 },
    { key: "instructions", header: "instructions for the AI", width: 40 },
    { key: "memo", header: "your notes", width: 30 },
    { key: "version", header: "version", width: 8 },
  ];
  const rows = [];
  for (const set of sets) {
    const inSet = codes.filter((c) => c.setId === set.id);
    for (const code of inSet) {
      const parent = code.condition ? inSet.find((c) => c.key === code.condition.codeKey) : null;
      const base = {
        set: set.name, applies_to: UNIT_TYPES[set.applies_to] ?? set.applies_to, code: code.name, key: code.key, type: CODE_TYPES[code.type] ?? code.type,
        unit: UNIT_TYPES[code.unit ?? set.applies_to], definition: code.definition, instructions: code.instructions, memo: code.memo, version: code.version,
        scale: code.scale ? `${code.scale.min} (${code.scale.minLabel || "low"}) to ${code.scale.max} (${code.scale.maxLabel || "high"})` : "",
        condition: code.condition ? `${parent?.name ?? code.condition.codeKey} is ${code.condition.values.map((v) => (parent ? valueLabel({ ...parent, type: parent.type === "multi" ? "category" : parent.type }, parent.type === "yes_no" ? v === "true" : v) : v)).join(" or ")}` : "",
      };
      rows.push(base);
      for (const o of code.options ?? []) {
        rows.push({ set: set.name, code: code.name, key: code.key, category: o.label, category_value: o.value, superior: o.parent ? code.options.find((x) => x.value === o.parent)?.label ?? o.parent : "", category_definition: o.definition ?? "" });
      }
    }
  }
  return { name: "Codebook", columns, rows };
}

function aboutTable(project, data, tables, filters) {
  const rows = [
    ["Project", project.name],
    ["Exported", new Date().toISOString().replace("T", " ").slice(0, 16) + " (UTC)"],
    ["Filters", filters || "none (all interactions)"],
    ["Conversations", data.convs.length],
    ["", ""],
    ["Sheet", "What it contains"],
    ["Conversations", "One row per conversation: type, persona, bot version, run, planned scenario, how it ended, message counts, satisfaction, rapport as perceived by simulated users, questionnaire scores, and conversation-level codes (yours and the AI's)."],
    ["Messages", "One row per message: speaker, text, whether the bot gave its no-answer message, response time, planned simulation events, and the codes applied to that message (yours and the AI's). Codes on bot replies with the user message they answer are on the bot reply's row."],
    ["Codes", "One row per code applied (long format): code set, code and version, coder (you or AI), value (with superior categories), your note or the AI's reason, highlighted passages, and the unit coded."],
    ...tables.filter((t) => t.name.startsWith("Q – ")).map((t) => [t.name, `Answers to the questionnaire “${t.title}”: one row per conversation, one column per question (id: wording), plus any standard scores.`]),
    ["Codebook", "Every code set, code and category, with definitions, conditions, AI instructions and your notes."],
    ["", ""],
    ["Notes", "Values are written as their labels (e.g. “Conventionally indirect › 7 Query preparatory”); “value (as stored)” on the Codes sheet has the short form. Scale, number and score columns are numbers. Times are in UTC."],
  ];
  return { name: "About", columns: [{ key: "a", header: "Conversation Design Workbench export", width: 22 }, { key: "b", header: "", width: 110 }], rows: rows.map(([a, b]) => ({ a, b })) };
}

const LEVELS = {
  conversations: (d) => conversationsTable(d),
  messages: (d) => messagesTable(d),
  codes: (d) => codesTable(d),
  codebook: (d) => codebookTable(d.sets, d.codes),
};

function filterText(q) {
  return [["kind", "type"], ["personaId", "persona"], ["runId", "run"], ["versionId", "bot version"], ["questionnaireId", "questionnaire answered"]]
    .filter(([k]) => q.get(k)).map(([k, l]) => `${l}: ${k === "kind" ? KIND_LABELS[q.get(k)] ?? q.get(k) : q.get(k)}`).join("; ");
}

// The passages the bot was given for each reply (from its knowledge base search).
function passagesTable(data) {
  const convById = Object.fromEntries(data.convs.map((c) => [c.id, c]));
  const rows = [];
  for (const m of data.messages) {
    if (m.role === "user" || !Array.isArray(m.meta?.passages)) continue;
    const c = convById[m.conversation_id] ?? {};
    m.meta.passages.forEach((p, i) => rows.push({
      conversation_id: m.conversation_id, conversation: c.title ?? "", message_no: m.idx + 1, rank: i + 1,
      document: p.documentTitle ?? "", passage_no: typeof p.idx === "number" ? p.idx + 1 : null,
      score: typeof p.score === "number" ? Math.round(p.score * 1000) / 1000 : null, text: p.text ?? "", message_id: m.id,
    }));
  }
  return {
    name: "Passages",
    columns: [
      { key: "conversation_id", header: "conversation_id", width: 38 }, { key: "conversation", header: "conversation", width: 24 },
      { key: "message_no", header: "bot reply (message no.)", width: 10 }, { key: "rank", header: "rank", width: 6 },
      { key: "document", header: "document", width: 24 }, { key: "passage_no", header: "passage no.", width: 8 },
      { key: "score", header: "search score", width: 8 }, { key: "text", header: "passage text", width: 70 }, { key: "message_id", header: "message_id", width: 38 },
    ],
    rows,
  };
}

// ---------- the project's setup: chatbot, personas, framework, questionnaires, settings ----------

const kv = (name, pairs) => ({ name, columns: [{ key: "k", header: "setting", width: 28 }, { key: "v", header: "value", width: 90 }], rows: pairs.map(([k, v]) => ({ k, v: v ?? "" })) });
const botRow = (label, s = {}, extra = {}) => ({
  version: label, model: s.model ?? DEFAULT_BOT.model, effort: s.effort ?? DEFAULT_BOT.effort, top_k: s.topK ?? DEFAULT_BOT.topK, max_tokens: s.maxTokens ?? DEFAULT_BOT.maxTokens,
  no_answer: s.noAnswerMessage ?? DEFAULT_BOT.noAnswerMessage, system_prompt: s.systemPrompt ?? DEFAULT_BOT.systemPrompt, ...extra,
});

export async function setupData(db, project) {
  const [versions, documents, chunks, personas, questionnaires, runs] = await Promise.all([
    db.query("SELECT * FROM bot_versions WHERE project_id = $1 ORDER BY version_no", [project.id]),
    db.query("SELECT * FROM documents WHERE project_id = $1 ORDER BY created_at", [project.id]),
    db.query("SELECT document_id, idx, text FROM chunks WHERE project_id = $1 ORDER BY document_id, idx", [project.id]),
    db.query("SELECT * FROM personas WHERE project_id = $1 ORDER BY created_at", [project.id]),
    db.query("SELECT * FROM questionnaires WHERE project_id = $1 ORDER BY created_at", [project.id]),
    db.query("SELECT * FROM runs WHERE project_id = $1 ORDER BY created_at", [project.id]),
  ]);
  return { project, versions, documents, chunks, personas, questionnaires, runs, framework: frameworkOf(project) };
}

export function setupTables(d, parts = ["project", "bot", "personas", "questionnaires", "chat"]) {
  const tables = [];
  const has = (p) => parts.includes(p);
  if (has("project")) {
    tables.push(kv("Project", [["Name", d.project.name], ["Description", d.project.description], ["Created", new Date(d.project.created_at).toISOString().slice(0, 16).replace("T", " ")], ["Exported", new Date().toISOString().slice(0, 16).replace("T", " ") + " (UTC)"]]));
  }
  if (has("bot")) {
    tables.push({
      name: "Bot versions",
      columns: [
        { key: "version", header: "version", width: 12 }, { key: "label", header: "label", width: 18 }, { key: "created", header: "saved", width: 18 },
        { key: "model", header: "model", width: 18 }, { key: "effort", header: "effort", width: 8 }, { key: "top_k", header: "passages per message", width: 10 },
        { key: "max_tokens", header: "max reply tokens", width: 10 }, { key: "no_answer", header: "no-answer message", width: 40 }, { key: "system_prompt", header: "system instructions", width: 90 },
      ],
      rows: [
        ...d.versions.map((v) => botRow(`v${v.version_no}`, v.settings, { label: v.label, created: new Date(v.created_at) })),
        botRow("draft (not saved as a version)", d.project.bot_draft ?? {}, { label: "" }),
      ],
    });
    const docTitle = Object.fromEntries(d.documents.map((x) => [x.id, x.title]));
    tables.push({
      name: "Documents",
      columns: [{ key: "title", header: "title", width: 30 }, { key: "type", header: "source", width: 10 }, { key: "ref", header: "file or web address", width: 40 }, { key: "chars", header: "characters", width: 10 }, { key: "chunks", header: "passages", width: 10 }, { key: "added", header: "added", width: 18 }],
      rows: d.documents.map((x) => ({ title: x.title, type: x.source_type, ref: x.source_ref, chars: x.char_count, chunks: x.chunk_count, added: new Date(x.created_at) })),
    });
    tables.push({
      name: "Knowledge base passages",
      columns: [{ key: "document", header: "document", width: 30 }, { key: "no", header: "passage no.", width: 10 }, { key: "text", header: "text", width: 100 }],
      rows: d.chunks.map((c) => ({ document: docTitle[c.document_id] ?? "", no: c.idx + 1, text: c.text })),
    });
  }
  if (has("personas")) {
    const dims = d.framework.dimensions;
    tables.push({
      name: "Personas",
      columns: [
        { key: "name", header: "name", width: 24 }, { key: "description", header: "description", width: 50 }, { key: "goal", header: "goal", width: 30 },
        { key: "style", header: "how they write", width: 40 }, { key: "language", header: "language background", width: 24 }, { key: "adversarial", header: "adversarial", width: 10 },
        ...dims.flatMap((x) => [{ key: `imp_${x.key}`, header: `${x.name}: importance`, width: 12 }, { key: `note_${x.key}`, header: `${x.name}: note`, width: 30 }]),
        { key: "created", header: "created", width: 18 },
      ],
      rows: d.personas.map((p) => ({
        name: p.data.name, description: p.data.description, goal: p.data.goal, style: p.data.communicationStyle, language: p.data.languageBackground, adversarial: p.data.adversarial ? "yes" : "no",
        ...Object.fromEntries(dims.flatMap((x) => [[`imp_${x.key}`, p.data.rapport?.[x.key]?.importance ?? ""], [`note_${x.key}`, p.data.rapport?.[x.key]?.note ?? ""]])),
        created: new Date(p.created_at),
      })),
    });
    tables.push({
      name: "Rapport framework",
      columns: [{ key: "dimension", header: "dimension", width: 18 }, { key: "definition", header: "definition", width: 60 }, { key: "kind", header: "behaviour", width: 14 }, { key: "behaviour", header: "", width: 60 }],
      rows: d.framework.dimensions.flatMap((x) => [
        { dimension: x.name, definition: x.definition },
        ...x.builds.map((b) => ({ dimension: x.name, kind: "builds rapport", behaviour: b })),
        ...x.breaks.map((b) => ({ dimension: x.name, kind: "breaks rapport", behaviour: b })),
      ]),
    });
  }
  if (has("questionnaires")) tables.push(questionnaireQuestionsTable(d.questionnaires));
  if (has("chat")) {
    const s = d.project.share ?? {};
    tables.push(kv("Real-user chat", [
      ["Link switched on", s.enabled ? "yes" : "no"], ["Title shown", s.title], ["Information before the chat", s.welcome],
      ["Consent asked", s.requireConsent ? "yes" : "no"], ["Consent statement", s.consentText], ["Satisfaction rating asked", s.askRating ? "yes" : "no"],
      ["“Talk to a person” button", s.offerHuman ? "yes" : "no"], ["Message after “Talk to a person”", s.humanMessage],
      ["Questionnaire after the chat", d.questionnaires.find((q) => q.id === s.questionnaireId)?.data?.title ?? "none"],
      ["Most chats per 24 hours", s.dailyLimit], ["Most messages per chat", s.maxMessages],
    ]));
    tables.push({
      name: "Runs",
      columns: [{ key: "label", header: "run", width: 40 }, { key: "kind", header: "kind", width: 14 }, { key: "created", header: "started", width: 18 }, { key: "settings", header: "settings", width: 90 }],
      rows: d.runs.map((r) => ({ label: r.label, kind: r.kind === "simulated" ? "simulation" : r.kind === "questions" ? "test questions" : r.kind, created: new Date(r.created_at), settings: Object.entries(r.settings ?? {}).filter(([k]) => !/Id$|Ids$/.test(k)).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("; ") })),
    });
  }
  return tables;
}

function questionnaireQuestionsTable(rows) {
  const out = [];
  for (const q of rows) {
    out.push({ questionnaire: q.data.title, no: null, id: "", kind: "introduction", text: q.data.intro });
    q.data.questions.forEach((x, i) => out.push({
      questionnaire: q.data.title, no: i + 1, id: x.id, kind: x.kind === "item" ? `${INSTRUMENTS[x.source]?.name.split(" (")[0] ?? x.source} item ${x.index + 1}` : x.type,
      text: x.text,
      answer: x.kind === "item" ? `1–${INSTRUMENTS[x.source]?.points} (${INSTRUMENTS[x.source]?.anchors.join(" … ").toLowerCase()})` : x.type === "rating" ? `${x.min}–${x.max}${x.low || x.high ? ` (${x.low || "…"} … ${x.high || "…"})` : ""}` : x.options ? x.options.join("; ") : x.type === "yes_no" ? "yes / no" : "free text",
    }));
  }
  return {
    name: "Questionnaires",
    columns: [{ key: "questionnaire", header: "questionnaire", width: 26 }, { key: "no", header: "no.", width: 6 }, { key: "id", header: "question id", width: 12 }, { key: "kind", header: "kind", width: 18 }, { key: "text", header: "question", width: 60 }, { key: "answer", header: "answer scale or options", width: 40 }],
    rows: out,
  };
}

// ---------- sending files, with a record in the export history ----------

export async function logExport(db, projectId, url, label, fileName, bytes, details = "") {
  try {
    await db.query("INSERT INTO export_log (id, project_id, label, path, file_name, bytes, details) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [randomUUID(), projectId, String(label).slice(0, 300), `${url.pathname}${url.search}`.slice(0, 2000), fileName.slice(0, 300), bytes, String(details).slice(0, 1000)]);
  } catch (err) {
    console.error("export log", err);
  }
}

// Tables as a file: ?format=csv (the first table, or ?table=n) or Excel (all tables).
export async function sendTables(db, projectId, url, label, baseName, tables, details = "") {
  const format = url.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  if (format === "csv") {
    const i = Math.max(0, Math.min(tables.length - 1, Number(url.searchParams.get("table")) || 0));
    const body = toCsv(tables[i]);
    const fileName = `${baseName}${tables.length > 1 ? `-${slug(tables[i].name)}` : ""}.csv`;
    await logExport(db, projectId, url, label, fileName, Buffer.byteLength(body), details);
    return download(body, fileName, "text/csv; charset=utf-8");
  }
  const body = await workbook(tables);
  await logExport(db, projectId, url, label, `${baseName}.xlsx`, body.length, details);
  return download(body, `${baseName}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

// ---------- NVivo ----------

function qdcCodebook(sets, codes) {
  const lines = ['<?xml version="1.0" encoding="utf-8"?>', '<CodeBook xmlns="urn:QDA-XML:codebook:1.0" origin="Conversation Design Workbench">', "  <Codes>"];
  const indent = (n) => "  ".repeat(n);
  const codeEl = (n, name, description, codable, children = []) => {
    const desc = description ? `${indent(n + 1)}<Description>${xml(description)}</Description>` : null;
    if (!children.length && !desc) return [`${indent(n)}<Code guid="${randomUUID()}" name="${xml(name)}" isCodable="${codable}"/>`];
    return [`${indent(n)}<Code guid="${randomUUID()}" name="${xml(name)}" isCodable="${codable}">`, ...(desc ? [desc] : []), ...children, `${indent(n)}</Code>`];
  };
  for (const set of sets) {
    const inSet = codes.filter((c) => c.setId === set.id);
    const setChildren = inSet.flatMap((code) => {
      const options = code.options ?? (code.type === "yes_no" ? [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] : []);
      const branch = (parent, n) => options.filter((o) => (o.parent ?? null) === parent).flatMap((o) => codeEl(n, o.label, o.definition, true, branch(o.value, n + 1)));
      const description = [code.definition, code.instructions ? `Instructions: ${code.instructions}` : ""].filter(Boolean).join("\n\n");
      return codeEl(3, code.name, description, !options.length, branch(null, 4));
    });
    lines.push(...codeEl(2, set.name, set.description, false, setChildren));
  }
  lines.push("  </Codes>", "</CodeBook>", "");
  return lines.join("\n");
}

function nvivoDocument(c, msgs) {
  const out = [`${c.title || "Conversation"}`, ""];
  for (const m of msgs) {
    // One paragraph per turn, starting with the speaker, so NVivo can autocode by speaker.
    const text = plain(m.text).split(/\n+/).map((l) => l.trim()).filter(Boolean).join(" ");
    out.push(`${m.role === "user" ? "User" : "Chatbot"}: ${text}`, "");
  }
  return out.join("\r\n");
}

const NVIVO_GUIDE = (project, count, hasCodes) => `Conversation Design Workbench: NVivo package
Project: ${project}
Exported: ${new Date().toISOString().slice(0, 16).replace("T", " ")} (UTC)
Conversations: ${count}

WHAT IS IN THIS PACKAGE
- documents/        One text file per conversation. Each turn is one paragraph that starts
                    with the speaker ("User:" or "Chatbot:").
- classification.xlsx (and .csv)
                    One row per document (column "Name" = the file name without .txt), with
                    attributes: type, persona, bot version, run, planned scenario, outcome,
                    satisfaction, perceived rapport, questionnaire scores, and more.
${hasCodes ? `- codebook.qdc      Your code sets as a REFI-QDA codebook: code sets, codes and categories
                    (with superior and subordinate categories) and their definitions.
` : ""}- GUIDE.txt         This guide.

STEP BY STEP (NVivo 14 / NVivo 15; menus are similar in NVivo 12 and on Mac)
1. Unzip the package into a folder.
2. Create a new NVivo project, or open an existing one.
3. Import the conversations: Import > Files (Windows: Import tab > Files; Mac: Import >
   Documents). Select all the .txt files in the documents folder. Each becomes a file
   named like the text file.
4. Import the attributes: Import > Classification Sheets. Choose classification.xlsx.
   - Classification type: File classification. Create a new classification, e.g.
     "Conversation".
   - Choose to assign the classification to existing files, matched by name (the "Name"
     column matches the file names).
   - Check that number columns (satisfaction, scores, bot version) are imported as
     numbers.
5. Optional, code by speaker: select the files, then Autocode > Speaker name (Windows:
   Home > Autocode > "Identify speakers"). Enter the speaker names "User" and "Chatbot".
   This creates codes with everything each speaker said.
${hasCodes ? `6. Import your codebook: Import > Codebook, and choose codebook.qdc. Code sets become
   parent codes, codes and categories become child codes, with their descriptions.
   Coding done in the Workbench is not transferred (NVivo cannot import it); use the
   Codes sheet of the Excel export to compare, or code again in NVivo.
` : ""}
TIPS
- Use the attributes to compare groups with crosstab and framework queries, e.g. by type
  (real users vs simulated), persona or bot version.
- The Excel export (Results > Export) has the same data in spreadsheet form, including
  every code applied in the Workbench (yours and the AI's).
`;

// ---------- code sets as files ----------

function codeSetFile(set, codes) {
  return {
    format: CODE_SET_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    name: set.name,
    description: set.description,
    appliesTo: set.applies_to,
    source: set.data?.source ?? "",
    codes: codes.map(({ id: _i, setId: _s, version: _v, ...c }) => c),
  };
}

// The data tables of a project (or of the conversations chosen by the filters).
function dataTables(project, data, q) {
  const tables = [conversationsTable(data), messagesTable(data), codesTable(data), passagesTable(data), ...questionnaireTables(data), codebookTable(data.sets, data.codes)];
  return [aboutTable(project, data, tables, filterText(q)), ...tables];
}

function nvivoFiles(project, data) {
  const byConv = {};
  for (const m of data.messages) (byConv[m.conversation_id] ??= []).push(m);
  const files = {};
  const names = new Map();
  const used = new Set();
  data.convs.forEach((c, i) => {
    let name = `${String(i + 1).padStart(3, "0")} ${String(c.title || "Conversation").replace(/[\\/:*?"<>|#%{}~&]/g, " ").replace(/\s+/g, " ").trim()}`.slice(0, 80).trim();
    while (used.has(name.toLowerCase())) name = `${name}_`;
    used.add(name.toLowerCase());
    names.set(c.id, name);
    files[`documents/${name}.txt`] = strToU8(`\uFEFF${nvivoDocument(c, byConv[c.id] ?? [])}`);
  });
  const conv = conversationsTable({ ...data, codes: [], annotations: [] });
  const skip = new Set(["title", "created_at", "ended_at", "rating_comment"]);
  const table = {
    name: "Conversations",
    columns: [{ key: "name", header: "Name", width: 30 }, ...conv.columns.filter((c) => !skip.has(c.key) && c.key !== "conversation_id"), { key: "conversation_id", header: "conversation_id", width: 38 }],
    rows: conv.rows.map((r) => ({ ...r, name: names.get(r.conversation_id) })),
  };
  table.columns = table.columns.filter((c) => c.key === "name" || table.rows.some((r) => r[c.key] !== null && r[c.key] !== undefined && r[c.key] !== ""));
  return { files, table, hasCodes: data.codes.length > 0 };
}

async function nvivoZipFiles(project, data, prefix) {
  const { files, table, hasCodes } = nvivoFiles(project, data);
  files["classification.xlsx"] = new Uint8Array(await workbook([table]));
  files["classification.csv"] = strToU8(toCsv(table));
  if (hasCodes) files["codebook.qdc"] = strToU8(qdcCodebook(data.sets, data.codes));
  files["GUIDE.txt"] = strToU8(NVIVO_GUIDE(project.name, data.convs.length, hasCodes));
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [`${prefix}${k}`, v]));
}

// A conversation as a readable transcript.
function transcriptText(c, msgs, q) {
  const meta = c.meta ?? {};
  const head = [
    c.title || "Conversation",
    [KIND_LABELS[kindOf(c)], meta.personaName && `Persona: ${meta.personaName}`, c.version_no && `Bot v${c.version_no}`, new Date(c.created_at).toISOString().slice(0, 16).replace("T", " ")].filter(Boolean).join(" · "),
    meta.rating ? `Satisfaction: ${meta.rating.score}/5${meta.rating.comment ? ` “${meta.rating.comment}”` : ""}` : "",
    "",
  ].filter((x, i) => x || i === 3);
  const lines = msgs.map((m, i) => `${String(i + 1).padStart(2, " ")}  ${m.role === "user" ? (meta.personaName ? meta.personaName.toUpperCase() : "USER") : "BOT"}: ${plain(m.text).replace(/\n/g, "\n      ")}`);
  const rec = normaliseRecord(q);
  const qLines = rec ? ["", `QUESTIONNAIRE: ${rec.title}`, ...(rec.questions ?? []).map((x) => `- ${x.text}: ${answerLabel(rec.answers?.[x.id]) ?? "–"}`)] : [];
  return [...head, ...lines, ...qLines, ""].join("\r\n");
}

const FORMAT_LABEL = { xlsx: "Excel", csv: "CSV" };

export function exportRoutes({ HttpError, loadProject }) {
  const fmt = (url) => FORMAT_LABEL[url.searchParams.get("format") === "csv" ? "csv" : "xlsx"];

  // All the data (or the conversations chosen by the filters), as Excel or one sheet as CSV.
  async function exportSpreadsheet({ db }, { id }, _body, url) {
    const project = await loadProject(db, id);
    const q = url.searchParams;
    const data = await loadExportData(db, id, q);
    const base = `${slug(project.name)}-${today()}`;
    const filters = filterText(q);
    if (q.get("format") === "csv") {
      const level = q.get("level") ?? "conversations";
      let table;
      if (LEVELS[level]) table = LEVELS[level](data);
      else if (level === "passages") table = passagesTable(data);
      else if (level === "questionnaire") {
        const tables = questionnaireTables(data);
        table = tables[0] ?? { columns: [{ key: "x", header: "no questionnaire answers" }], rows: [] };
      } else throw new HttpError(400, "Choose what to export: conversations, messages, codes, passages, questionnaire or codebook.");
      const body = toCsv(table);
      const fileName = `${base}-${level}.csv`;
      await logExport(db, id, url, `Data: ${table.name} (CSV)`, fileName, Buffer.byteLength(body), `${data.convs.length} conversations${filters ? `; ${filters}` : ""}`);
      return download(body, fileName, "text/csv; charset=utf-8");
    }
    const body = await workbook(dataTables(project, data, q));
    await logExport(db, id, url, "Data: all sheets (Excel)", `${base}.xlsx`, body.length, `${data.convs.length} conversations${filters ? `; ${filters}` : ""}`);
    return download(body, `${base}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  }

  async function exportNvivo({ db }, { id }, _body, url) {
    const project = await loadProject(db, id);
    const data = await loadExportData(db, id, url.searchParams);
    if (!data.convs.length) throw new HttpError(400, "There are no conversations to export with these filters.");
    const zip = zipSync(await nvivoZipFiles(project, data, `${slug(project.name)}-nvivo/`), { level: 6 });
    const fileName = `${slug(project.name)}-nvivo-${today()}.zip`;
    const filters = filterText(url.searchParams);
    await logExport(db, id, url, "NVivo package", fileName, zip.length, `${data.convs.length} conversations${filters ? `; ${filters}` : ""}`);
    return download(zip, fileName, "application/zip");
  }

  // The project's setup: chatbot (versions, documents, passages), personas, framework,
  // questionnaires, chat settings, runs. ?part= limits it; ?format=json gives one file.
  async function exportSetup({ db }, { id }, _body, url) {
    const project = await loadProject(db, id);
    const d = await setupData(db, project);
    const parts = { bot: ["bot"], personas: ["personas"], questionnaires: ["questionnaires"], chat: ["chat"] }[url.searchParams.get("part")] ?? ["project", "bot", "personas", "questionnaires", "chat"];
    const names = { bot: "Chatbot", personas: "Personas and rapport framework", questionnaires: "Questionnaires", chat: "Real-user chat settings and runs" };
    const label = parts.length === 1 ? names[parts[0]] : "Project setup";
    const base = `${slug(project.name)}-${parts.length === 1 ? slug(names[parts[0]]) : "setup"}-${today()}`;
    if (url.searchParams.get("format") === "json") {
      const docTitle = Object.fromEntries(d.documents.map((x) => [x.id, x.title]));
      const json = JSON.stringify({
        format: "conversation-design-workbench/project-setup", version: 1, exportedAt: new Date().toISOString(),
        project: { name: project.name, description: project.description },
        ...(parts.includes("bot") ? {
          botDraft: project.bot_draft, botVersions: d.versions.map((v) => ({ version: v.version_no, label: v.label, savedAt: v.created_at, settings: v.settings })),
          documents: d.documents.map((x) => ({ title: x.title, source: x.source_type, ref: x.source_ref, passages: d.chunks.filter((c) => c.document_id === x.id).map((c) => c.text) })),
        } : {}),
        ...(parts.includes("personas") ? { personas: d.personas.map((p) => p.data), rapportFramework: d.framework } : {}),
        ...(parts.includes("questionnaires") ? { questionnaires: d.questionnaires.map((q) => q.data) } : {}),
        ...(parts.includes("chat") ? { realUserChat: (({ token: _t, ...rest }) => rest)(project.share ?? {}), runs: d.runs.map((r) => ({ label: r.label, kind: r.kind, startedAt: r.created_at, settings: r.settings })) } : {}),
      }, (k, v) => (k === "document_id" ? docTitle[v] ?? v : v), 2);
      await logExport(db, id, url, `${label} (JSON)`, `${base}.json`, Buffer.byteLength(json));
      return download(json, `${base}.json`, "application/json; charset=utf-8");
    }
    return sendTables(db, id, url, `${label} (${fmt(url)})`, base, setupTables(d, parts));
  }

  // One conversation: a transcript (.txt), or Excel with its messages, codes, passages and answers.
  async function exportConversation({ db }, { id }, _body, url) {
    const [conv] = await db.query("SELECT project_id, title FROM conversations WHERE id = $1", [id]);
    if (!conv) throw new HttpError(404, "That conversation does not exist.");
    const project = await loadProject(db, conv.project_id);
    const data = await loadExportData(db, conv.project_id, new URLSearchParams([["conversationId", id]]));
    const c = data.convs[0];
    const base = `${slug(c.title || "conversation")}-${today()}`;
    if (url.searchParams.get("format") === "txt") {
      const body = `\uFEFF${transcriptText(c, data.messages, c.meta?.questionnaire)}`;
      await logExport(db, conv.project_id, url, `Conversation “${c.title}” (transcript)`, `${base}.txt`, Buffer.byteLength(body));
      return download(body, `${base}.txt`, "text/plain; charset=utf-8");
    }
    const tables = [conversationsTable(data), messagesTable(data), codesTable(data), passagesTable(data), ...questionnaireTables(data)].filter((t) => t.name === "Conversations" || t.name === "Messages" || t.rows.length);
    return sendTables(db, conv.project_id, url, `Conversation “${c.title}” (${fmt(url)})`, base, tables);
  }

  // A questionnaire: its questions, or its answers (one row per conversation).
  async function exportQuestionnaire({ db }, { id }, _body, url) {
    const [row] = await db.query("SELECT * FROM questionnaires WHERE id = $1", [id]);
    if (!row) throw new HttpError(404, "That questionnaire does not exist.");
    await loadProject(db, row.project_id);
    const part = url.searchParams.get("part") === "answers" ? "answers" : "questions";
    const base = `${slug(row.data.title)}-${part}-${today()}`;
    if (part === "questions") return sendTables(db, row.project_id, url, `Questionnaire “${row.data.title}”: questions (${fmt(url)})`, base, [questionnaireQuestionsTable([row])]);
    const data = await loadExportData(db, row.project_id, new URLSearchParams([["questionnaireId", id]]));
    const tables = questionnaireTables({ ...data, questionnaires: [row] });
    const table = tables[0] ?? { name: `Q – ${row.data.title}`, columns: [{ key: "x", header: "nobody has answered this questionnaire yet" }], rows: [] };
    return sendTables(db, row.project_id, url, `Questionnaire “${row.data.title}”: answers (${fmt(url)})`, base, [table], `${table.rows.length} answered`);
  }

  // Everything in one zip: the data, the setup, the NVivo package and the code sets.
  async function exportArchive({ db }, { id }, _body, url) {
    const project = await loadProject(db, id);
    const q = new URLSearchParams();
    const data = await loadExportData(db, id, q);
    const setup = await setupData(db, project);
    const root = `${slug(project.name)}-archive-${today()}/`;
    const files = {
      [`${root}data.xlsx`]: new Uint8Array(await workbook(dataTables(project, data, q))),
      [`${root}setup.xlsx`]: new Uint8Array(await workbook(setupTables(setup))),
      ...(data.convs.length ? await nvivoZipFiles(project, data, `${root}nvivo/`) : {}),
    };
    for (const set of data.sets) {
      const codes = data.codes.filter((c) => c.setId === set.id);
      const name = slug(set.name);
      files[`${root}code-sets/${name}.json`] = strToU8(JSON.stringify(codeSetFile(set, codes), null, 2));
      files[`${root}code-sets/${name}.qdc`] = strToU8(qdcCodebook([set], codes));
    }
    files[`${root}README.txt`] = strToU8([
      `Conversation Design Workbench: complete archive of “${project.name}”`,
      `Exported ${new Date().toISOString().slice(0, 16).replace("T", " ")} (UTC). ${data.convs.length} conversations.`,
      "",
      "data.xlsx    All conversations, messages, codes applied, passages given to the bot, questionnaire answers and the codebook (see its About sheet).",
      "setup.xlsx   The project's setup: bot versions and their instructions, documents and knowledge base passages, personas, the rapport framework, questionnaires, real-user chat settings and runs.",
      "nvivo/       The NVivo package: documents, classification sheet, REFI-QDA codebook and GUIDE.txt.",
      "code-sets/   Each code set as a Workbench file (.json, to import into a project) and as a REFI-QDA codebook (.qdc).",
      "",
    ].join("\r\n"));
    const zip = zipSync(files, { level: 6 });
    const fileName = `${slug(project.name)}-archive-${today()}.zip`;
    await logExport(db, id, url, "Complete archive (zip)", fileName, zip.length, `${data.convs.length} conversations, ${data.sets.length} code sets`);
    return download(zip, fileName, "application/zip");
  }

  async function loadSetWithCodes(db, id) {
    const [set] = await db.query("SELECT * FROM code_sets WHERE id = $1", [id]);
    if (!set) throw new HttpError(404, "That code set does not exist.");
    const rows = await db.query("SELECT * FROM codes WHERE set_id = $1 ORDER BY position, created_at", [id]);
    return { set, codes: rows.map((r) => ({ id: r.id, setId: r.set_id, version: r.version, ...r.data })) };
  }

  // A code set as a file: "workbench" (to import into another project), "qdc" (REFI-QDA
  // codebook for NVivo, ATLAS.ti, MAXQDA) or "xlsx" (readable codebook).
  async function exportCodeSet({ db }, { id }, _body, url) {
    const { set, codes } = await loadSetWithCodes(db, id);
    const format = url.searchParams.get("format") ?? "workbench";
    const base = `${slug(set.name)}-codebook`;
    if (format === "xlsx") return sendTables(db, set.project_id, url, `Code set “${set.name}” (spreadsheet)`, base, [codebookTable([set], codes)]);
    const [body, fileName, type, label] = format === "qdc"
      ? [qdcCodebook([set], codes), `${base}.qdc`, "application/xml; charset=utf-8", "REFI-QDA codebook"]
      : [JSON.stringify(codeSetFile(set, codes), null, 2), `${base}.json`, "application/json; charset=utf-8", "Workbench file"];
    await logExport(db, set.project_id, url, `Code set “${set.name}” (${label})`, fileName, Buffer.byteLength(body));
    return download(body, fileName, type);
  }

  // Imports a code set file exported from the Workbench (body: the file's contents).
  async function importCodeSet({ db }, { id }, body) {
    await loadProject(db, id);
    const file = body.file ?? body;
    if (file?.format !== CODE_SET_FORMAT || !Array.isArray(file.codes)) throw new HttpError(400, "This is not a code set file from the Conversation Design Workbench (Exports → Code sets → Workbench file).");
    if (!UNIT_TYPES[file.appliesTo]) throw new HttpError(400, "The file does not say what the codes apply to.");
    const keys = new Set();
    const codes = file.codes.slice(0, 200).map((c) => {
      const code = sanitiseCode(c, { keys });
      keys.add(code.key);
      return code;
    }).filter((c) => c.name);
    for (const c of codes) if (c.condition && !keys.has(c.condition.codeKey)) delete c.condition;
    const setId = randomUUID();
    const [{ pos }] = await db.query("SELECT COALESCE(max(position), 0) + 1 AS pos FROM code_sets WHERE project_id = $1", [id]);
    await db.query(
      "INSERT INTO code_sets (id, project_id, name, description, applies_to, position, data) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [setId, id, String(file.name || "Imported code set").slice(0, 200), String(file.description ?? "").slice(0, 3000), file.appliesTo, pos, JSON.stringify({ source: String(file.source ?? "").slice(0, 1000), ai: { model: DEFAULT_MODEL, effort: "low" } })],
    );
    for (const [i, code] of codes.entries()) {
      await db.query("INSERT INTO codes (id, set_id, project_id, position, version, data) VALUES ($1, $2, $3, $4, 1, $5)", [randomUUID(), setId, id, i + 1, JSON.stringify(code)]);
    }
    return { setId, name: file.name, codes: codes.length };
  }

  async function exportHistory({ db }, { id }) {
    await loadProject(db, id);
    const rows = await db.query("SELECT * FROM export_log WHERE project_id = $1 ORDER BY created_at DESC LIMIT 200", [id]);
    return { exports: rows.map((r) => ({ id: r.id, label: r.label, path: r.path, fileName: r.file_name, bytes: r.bytes, details: r.details, createdAt: r.created_at })) };
  }

  async function clearHistory({ db }, { id }) {
    await loadProject(db, id);
    await db.query("DELETE FROM export_log WHERE project_id = $1", [id]);
    return { ok: true };
  }

  return [
    ["GET", "/api/projects/:id/export", exportSpreadsheet],
    ["GET", "/api/projects/:id/export/nvivo", exportNvivo],
    ["GET", "/api/projects/:id/export/setup", exportSetup],
    ["GET", "/api/projects/:id/export/archive", exportArchive],
    ["GET", "/api/projects/:id/exports", exportHistory],
    ["DELETE", "/api/projects/:id/exports", clearHistory],
    ["GET", "/api/conversations/:id/export", exportConversation],
    ["GET", "/api/questionnaires/:id/export", exportQuestionnaire],
    ["GET", "/api/code-sets/:id/export", exportCodeSet],
    ["POST", "/api/projects/:id/code-sets/import", importCodeSet],
  ];
}
