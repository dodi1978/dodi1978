// Stage 5: questionnaires after the chat. Standard instruments (BUS-11, SUS, UMUX-LITE)
// and the researcher's own questions, for real users (after the public chat) and, if
// chosen, for simulated users (answered in character at the end of a simulation).
//
// Item wording is editable per project (e.g. "system" → "chatbot"); scoring follows the
// item positions, so keep the order and meaning of the standard items when editing.

import { personaProfile } from "./personas.js";
import { SIMULATOR_SYSTEM } from "./simulate.js";

const AGREE = ["Strongly disagree", "Strongly agree"];

export const INSTRUMENTS = {
  bus11: {
    name: "BUS-11 (chatBot Usability Scale)",
    source: "Borsci, S., Schmettow, M., Malizia, A., Chamberlain, A. & van der Velde, F. (2023). A confirmatory factorial analysis of the Chatbot Usability Scale: a multilanguage validation. Personal and Ubiquitous Computing, 27, 317–330. See also Borsci & Schmettow (2024).",
    points: 5,
    anchors: AGREE,
    checkWording: true,
    factors: [
      { key: "accessibility", name: "Perceived accessibility to chatbot functions", items: [0, 1] },
      { key: "functions", name: "Perceived quality of chatbot functions", items: [2, 3, 4] },
      { key: "conversation", name: "Perceived quality of conversation and information provided", items: [5, 6, 7, 8] },
      { key: "privacy", name: "Perceived privacy and security", items: [9] },
      { key: "time", name: "Time response", items: [10] },
    ],
    items: [
      "The chatbot function was easily detectable.",
      "It was easy to find the chatbot.",
      "Communicating with the chatbot was clear.",
      "The chatbot was able to keep track of context.",
      "The chatbot's responses were easy to understand.",
      "I find that the chatbot understands what I want and helps me achieve my goal.",
      "The chatbot gives me the appropriate amount of information.",
      "The chatbot only gives me the information I need.",
      "I feel like the chatbot's responses were accurate.",
      "I believe the chatbot informs me of any possible privacy issues.",
      "My waiting time for a response from the chatbot was short.",
    ],
    scoring: "Overall: the mean of the 11 items (1–5), shown as 0–100 ((mean − 1) / 4 × 100). Each factor: the mean of its items (1–5).",
  },
  sus: {
    name: "SUS (System Usability Scale)",
    source: "Brooke, J. (1996). SUS: A 'quick and dirty' usability scale. In P. W. Jordan et al. (Eds.), Usability Evaluation in Industry (pp. 189–194). Taylor & Francis.",
    points: 5,
    anchors: AGREE,
    items: [
      "I think that I would like to use this system frequently.",
      "I found the system unnecessarily complex.",
      "I thought the system was easy to use.",
      "I think that I would need the support of a technical person to be able to use this system.",
      "I found the various functions in this system were well integrated.",
      "I thought there was too much inconsistency in this system.",
      "I would imagine that most people would learn to use this system very quickly.",
      "I found the system very cumbersome to use.",
      "I felt very confident using the system.",
      "I needed to learn a lot of things before I could get going with this system.",
    ],
    scoring: "Odd items score (answer − 1), even items (5 − answer); the sum × 2.5 gives 0–100. 68 is about average (Sauro & Lewis).",
  },
  umux_lite: {
    name: "UMUX-LITE",
    source: "Lewis, J. R., Utesch, B. S. & Maher, D. E. (2013). UMUX-LITE: When there's no time for the SUS. Proceedings of CHI 2013, 2099–2102.",
    points: 7,
    anchors: AGREE,
    items: [
      "This system's capabilities meet my requirements.",
      "This system is easy to use.",
    ],
    scoring: "(item 1 + item 2 − 2) / 12 × 100 gives 0–100. The older regression to SUS-equivalent scores is not applied (it underestimates at high levels; Lah, Lewis & Šumak 2020).",
  },
};

export const OWN_TYPES = {
  rating: "Rating scale",
  choice: "Multiple choice: one answer",
  multi: "Multiple choice: several answers",
  yes_no: "Yes / no",
  text: "Open question",
};

// Questions saved before the rating scale had its own range.
const OLD_RATINGS = {
  likert5: { min: 1, max: 5, low: "Strongly disagree", high: "Strongly agree" },
  likert7: { min: 1, max: 7, low: "Strongly disagree", high: "Strongly agree" },
  scale10: { min: 0, max: 10, low: "Not at all", high: "Extremely" },
};

const text = (v, max) => String(v ?? "").trim().slice(0, max);
const int = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};

export const DEFAULT_QUESTIONNAIRE = {
  instruments: [],
  wording: {},
  removed: {},
  own: [],
  intro: "Please answer a few short questions about the chat. There are no right or wrong answers.",
  realUsers: true,
};

function sanitiseOwn(o, id) {
  let type = o.type;
  let rating = null;
  if (OLD_RATINGS[type]) {
    rating = OLD_RATINGS[type];
    type = "rating";
  }
  if (!OWN_TYPES[type]) type = "rating";
  const out = { id, text: text(o.text, 500), type };
  if (type === "rating") {
    const min = int(o.min ?? rating?.min, 0, 1, 1);
    out.min = min;
    out.max = int(o.max ?? rating?.max, min + 1, 10, 5);
    out.low = text(o.low ?? rating?.low ?? "", 60);
    out.high = text(o.high ?? rating?.high ?? "", 60);
  }
  if (type === "choice" || type === "multi") out.options = [...new Set((Array.isArray(o.options) ? o.options : []).map((x) => text(x, 120)).filter(Boolean))].slice(0, 15);
  return out;
}

// A project's questionnaire settings, cleaned.
export function sanitiseQuestionnaire(input = {}, previous = DEFAULT_QUESTIONNAIRE) {
  const q = { ...DEFAULT_QUESTIONNAIRE, ...previous, ...input };
  const instruments = (Array.isArray(q.instruments) ? q.instruments : []).filter((k) => INSTRUMENTS[k]);
  const wording = {};
  const removed = {};
  for (const [k, def] of Object.entries(INSTRUMENTS)) {
    const w = q.wording?.[k];
    if (Array.isArray(w) && w.length === def.items.length) {
      const items = w.map((t, i) => text(t, 400) || def.items[i]);
      if (items.some((t, i) => t !== def.items[i])) wording[k] = items;
    }
    // Items left out of a standard questionnaire (at least one item stays).
    const r = [...new Set((Array.isArray(q.removed?.[k]) ? q.removed[k] : []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < def.items.length))].sort((a, b) => a - b);
    if (r.length && r.length < def.items.length) removed[k] = r;
  }
  const ids = new Set();
  const own = (Array.isArray(q.own) ? q.own : []).slice(0, 40).map((o, i) => {
    let id = /^[a-z0-9_]{1,30}$/.test(o.id ?? "") ? o.id : `q${i + 1}`;
    while (ids.has(id)) id = `${id}_`;
    ids.add(id);
    return sanitiseOwn(o, id);
  }).filter((o) => o.text && (!o.options || o.options.length >= 2));
  return { instruments: [...new Set(instruments)], wording, removed, own, intro: text(q.intro, 1000), realUsers: q.realUsers !== false };
}

export function itemsOf(questionnaire, key) {
  return questionnaire.wording?.[key] ?? INSTRUMENTS[key].items;
}

const removedOf = (questionnaire, key) => questionnaire.removed?.[key] ?? [];

// What a participant (or simulated user) is shown. Items keep their position (index) in
// the published questionnaire, so answers can be scored however many were left out.
export function questionnaireForm(questionnaire) {
  return {
    intro: questionnaire.intro,
    instruments: questionnaire.instruments.map((k) => {
      const removed = removedOf(questionnaire, k);
      return {
        key: k, points: INSTRUMENTS[k].points, anchors: INSTRUMENTS[k].anchors,
        items: itemsOf(questionnaire, k).map((t, i) => ({ index: i, text: t })).filter((x) => !removed.includes(x.index)),
      };
    }),
    own: questionnaire.own,
  };
}

const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

// Scores for complete instruments; incomplete ones get no score. With items left out,
// BUS-11 is scored on the remaining items (marked "adapted"); SUS and UMUX-LITE have no
// standard score, because their published scoring needs every item.
export function scoreInstrument(key, answers, removed = []) {
  const def = INSTRUMENTS[key];
  if (!Array.isArray(answers) || answers.length !== def.items.length) return null;
  const asked = def.items.map((_, i) => i).filter((i) => !removed.includes(i));
  if (asked.some((i) => !Number.isInteger(answers[i]) || answers[i] < 1 || answers[i] > def.points)) return null;
  if (removed.length && key !== "bus11") return null;
  if (key === "sus") return { score: round(answers.reduce((n, a, i) => n + (i % 2 === 0 ? a - 1 : 5 - a), 0) * 2.5) };
  if (key === "umux_lite") return { score: round(((answers[0] + answers[1] - 2) / 12) * 100) };
  if (key === "bus11") {
    const meanOf = (xs) => xs.reduce((n, x) => n + x, 0) / xs.length;
    const m = meanOf(asked.map((i) => answers[i]));
    const factors = {};
    for (const f of def.factors) {
      const items = f.items.filter((i) => asked.includes(i));
      if (items.length) factors[f.key] = round(meanOf(items.map((i) => answers[i])), 2);
    }
    return { score: round(((m - 1) / 4) * 100), mean: round(m, 2), factors, ...(removed.length ? { adapted: true, items: asked.length } : {}) };
  }
  return null;
}

// Cleans submitted answers against the questionnaire and scores them. Instrument answers
// are arrays by item position (null for items not asked or not answered). Partial answers
// are kept (a participant may skip questions), but only complete instruments are scored.
export function recordAnswers(questionnaire, body = {}, by = "participant") {
  const answers = {};
  const scores = {};
  const removed = {};
  for (const k of questionnaire.instruments) {
    const def = INSTRUMENTS[k];
    const gone = removedOf(questionnaire, k);
    const raw = Array.isArray(body[k]) ? body[k] : [];
    const list = def.items.map((_, i) => {
      if (gone.includes(i)) return null;
      const v = Number(raw[i]);
      return Number.isInteger(v) && v >= 1 && v <= def.points ? v : null;
    });
    if (list.some((v) => v !== null)) answers[k] = list;
    if (gone.length) removed[k] = gone;
    const s = scoreInstrument(k, list, gone);
    if (s) scores[k] = s;
  }
  const own = {};
  for (const q of questionnaire.own) {
    const v = body.own?.[q.id];
    if (v === undefined || v === null || v === "") continue;
    if (q.type === "text") { if (text(v, 2000)) own[q.id] = text(v, 2000); }
    else if (q.type === "yes_no") own[q.id] = v === true || v === "yes" || v === "true";
    else if (q.type === "choice") { if (q.options.includes(String(v))) own[q.id] = String(v); }
    else if (q.type === "multi") {
      const picked = (Array.isArray(v) ? v : [v]).map(String).filter((x) => q.options.includes(x));
      if (picked.length) own[q.id] = [...new Set(picked)];
    } else {
      const n = Number(v);
      if (Number.isInteger(n) && n >= q.min && n <= q.max) own[q.id] = n;
    }
  }
  if (Object.keys(own).length) answers.own = own;
  if (!Object.keys(answers).length) return null;
  // The wording used, so later edits to the questionnaire do not change what was asked.
  const asked = Object.fromEntries(questionnaire.instruments.filter((k) => answers[k]).map((k) => [k, itemsOf(questionnaire, k)]));
  return { answers, scores, asked, ...(Object.keys(removed).length ? { removed } : {}), own: questionnaire.own.filter((q) => q.id in own), by, at: new Date().toISOString() };
}

const ratingLabel = (q) => `rating ${q.min}–${q.max}${q.low || q.high ? ` (${q.min} = ${q.low || "lowest"}, ${q.max} = ${q.high || "highest"})` : ""}`;
export const ownTypeLabel = (q) => (q.type === "rating" ? ratingLabel(q) : q.type === "choice" ? `one of: ${q.options.join(" / ")}` : q.type === "multi" ? `any of: ${q.options.join(" / ")}` : OWN_TYPES[q.type]);

// A simulated user fills in the questionnaire in character, after the conversation.
export async function answerInCharacter(claude, { model, effort = "low", persona, framework, goal, transcript, outcomeText, questionnaire }) {
  const form = questionnaireForm(questionnaire);
  const properties = {};
  const lines = [];
  for (const inst of form.instruments) {
    properties[inst.key] = { type: "array", items: { type: "integer", minimum: 1, maximum: inst.points }, minItems: inst.items.length, maxItems: inst.items.length };
    lines.push(`${inst.key} (answer each 1 = ${inst.anchors[0].toLowerCase()} … ${inst.points} = ${inst.anchors[1].toLowerCase()}, in this order):\n${inst.items.map((it, i) => `${i + 1}. ${it.text}`).join("\n")}`);
  }
  if (form.own.length) {
    const ownProps = {};
    for (const q of form.own) {
      if (q.type === "text") ownProps[q.id] = { type: "string" };
      else if (q.type === "yes_no") ownProps[q.id] = { type: "boolean" };
      else if (q.type === "choice") ownProps[q.id] = { type: "string", enum: q.options };
      else if (q.type === "multi") ownProps[q.id] = { type: "array", items: { type: "string", enum: q.options } };
      else ownProps[q.id] = { type: "integer", minimum: q.min, maximum: q.max };
    }
    properties.own = { type: "object", properties: ownProps, required: form.own.map((q) => q.id), additionalProperties: false };
    lines.push(`own (the researcher's questions):\n${form.own.map((q) => `- ${q.id}: ${q.text} [${ownTypeLabel(q)}]`).join("\n")}`);
  }
  const schema = { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
  const prompt = `PERSONA\n${personaProfile(persona, framework)}\n\nYOUR GOAL\n${goal || "(none given)"}\n\nCONVERSATION\n${transcript}\n\nHOW IT ENDED\n${outcomeText}\n\nAfter the chat you are asked to fill in a short questionnaire about the chatbot. Answer every item as this persona honestly would, based on what actually happened in the conversation and on what matters to them. Do not try to be consistent for its own sake; answer each item on its own terms.\n\n${lines.join("\n\n")}`;
  const result = await claude.complete({ model, effort, system: SIMULATOR_SYSTEM, messages: [{ role: "user", content: prompt }], maxTokens: 1500, schema });
  // Back from the items shown to their positions in the published questionnaire.
  const json = result.json ? { ...result.json } : null;
  if (json) {
    for (const inst of form.instruments) {
      const full = INSTRUMENTS[inst.key].items.map(() => null);
      inst.items.forEach((it, i) => { full[it.index] = json[inst.key]?.[i] ?? null; });
      json[inst.key] = full;
    }
  }
  return { ...result, record: json ? recordAnswers(questionnaire, json, "simulated") : null };
}
