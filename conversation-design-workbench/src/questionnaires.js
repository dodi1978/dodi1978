// Stage 5: questionnaires after the chat. A project keeps any number of questionnaires,
// each with a title and an ordered list of questions. A question is either a single item
// from a standard questionnaire (BUS-11, SUS, UMUX-LITE: the "item bank"), so you can put
// together your own selection, or one of your own questions (rating scale, multiple
// choice, yes/no, open). Standard scores are calculated when the items they need are
// included: SUS and UMUX-LITE need every item; BUS-11 is scored on the items included
// (marked "adapted" when not all 11 are).
//
// Real users answer the questionnaire linked to the shared chat; simulated users answer
// the one chosen for a run, in character.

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

export const itemId = (source, index) => `${source}_${index + 1}`;

// The questions of a standard questionnaire, as they are added from the item bank.
export function instrumentQuestions(source) {
  return INSTRUMENTS[source].items.map((t, i) => ({ id: itemId(source, i), kind: "item", source, index: i, text: t }));
}

function sanitiseQuestion(o, usedIds, n) {
  if (o?.kind === "item" || INSTRUMENTS[o?.source]) {
    const def = INSTRUMENTS[o.source];
    const index = Number(o.index);
    if (!def || !Number.isInteger(index) || index < 0 || index >= def.items.length) return null;
    const id = itemId(o.source, index);
    if (usedIds.has(id)) return null; // each item at most once
    usedIds.add(id);
    return { id, kind: "item", source: o.source, index, text: text(o.text, 400) || def.items[index] };
  }
  let type = o?.type;
  let rating = null;
  if (OLD_RATINGS[type]) {
    rating = OLD_RATINGS[type];
    type = "rating";
  }
  if (!OWN_TYPES[type]) type = "rating";
  // Own questions keep their id; new ones are numbered by the caller once they are kept.
  const keep = /^q[a-z0-9_]{1,30}$/.test(o?.id ?? "") && !usedIds.has(o.id) ? o.id : null;
  const out = { id: keep, kind: "own", type, text: text(o?.text, 500) };
  if (type === "rating") {
    const min = int(o.min ?? rating?.min, 0, 1, 1);
    out.min = min;
    out.max = int(o.max ?? rating?.max, min + 1, 10, 5);
    out.low = text(o.low ?? rating?.low ?? "", 60);
    out.high = text(o.high ?? rating?.high ?? "", 60);
  }
  if (type === "choice" || type === "multi") out.options = [...new Set((Array.isArray(o.options) ? o.options : []).map((x) => text(x, 120)).filter(Boolean))].slice(0, 15);
  if (!out.text || (out.options && out.options.length < 2)) return null;
  if (!out.id) {
    let k = n;
    while (usedIds.has(`q${k}`)) k++;
    out.id = `q${k}`;
  }
  usedIds.add(out.id);
  return out;
}

export const DEFAULT_INTRO = "Please answer a few short questions about the chat. There are no right or wrong answers.";

// A questionnaire as saved: title, introduction and its questions in order.
export function sanitiseQuestionnaire(input = {}) {
  const list = (Array.isArray(input.questions) ? input.questions : []).slice(0, 80);
  // Existing ids are kept; new own questions are numbered after the highest one used.
  const used = new Set(list.map((q) => q?.id).filter((id) => /^q[a-z0-9_]{1,30}$/.test(id ?? "")));
  const taken = new Set();
  let n = Math.max(0, ...[...used].map((id) => Number(/^q(\d+)/.exec(id)?.[1]) || 0));
  const questions = [];
  for (const q of list) {
    const isOwn = !(q?.kind === "item" || INSTRUMENTS[q?.source]);
    const hasId = isOwn && used.has(q?.id) && !taken.has(q.id);
    const clean = sanitiseQuestion(hasId ? q : isOwn ? { ...q, id: undefined } : q, taken, n + 1);
    if (!clean) continue;
    if (isOwn && !hasId) n = Number(/^q(\d+)/.exec(clean.id)?.[1]) || n;
    questions.push(clean);
  }
  return {
    title: text(input.title, 120) || "Untitled questionnaire",
    intro: input.intro === undefined ? DEFAULT_INTRO : text(input.intro, 1000),
    questions,
  };
}

// Which standard scores a questionnaire can give, from the items it includes.
export function scoringPlan(questions) {
  const plan = {};
  for (const [k, def] of Object.entries(INSTRUMENTS)) {
    const included = questions.filter((q) => q.kind === "item" && q.source === k).map((q) => q.index).sort((a, b) => a - b);
    if (!included.length) continue;
    const complete = included.length === def.items.length;
    plan[k] = { included, complete, scored: complete || k === "bus11", adapted: !complete && k === "bus11" };
  }
  return plan;
}

export const ITEM_SCALE = (source) => ({ points: INSTRUMENTS[source].points, anchors: INSTRUMENTS[source].anchors });

// What a participant (or simulated user) is shown, in order.
export function questionnaireForm(doc) {
  return {
    title: doc.title,
    intro: doc.intro,
    questions: doc.questions.map((q) => (q.kind === "item" ? { id: q.id, kind: "item", type: "rating", text: q.text, min: 1, max: INSTRUMENTS[q.source].points, low: INSTRUMENTS[q.source].anchors[0], high: INSTRUMENTS[q.source].anchors[1] } : q)),
  };
}

const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const meanOf = (xs) => xs.reduce((n, x) => n + x, 0) / xs.length;

// Standard scores from the answers to the items included (answers keyed by question id).
export function scoreAnswers(questions, answers) {
  const scores = {};
  for (const [k, p] of Object.entries(scoringPlan(questions))) {
    if (!p.scored) continue;
    const def = INSTRUMENTS[k];
    const vals = p.included.map((i) => answers[itemId(k, i)]);
    if (vals.some((v) => !Number.isInteger(v) || v < 1 || v > def.points)) continue;
    const at = (i) => answers[itemId(k, i)];
    if (k === "sus") scores.sus = { score: round(def.items.reduce((n, _, i) => n + (i % 2 === 0 ? at(i) - 1 : 5 - at(i)), 0) * 2.5) };
    if (k === "umux_lite") scores.umux_lite = { score: round(((at(0) + at(1) - 2) / 12) * 100) };
    if (k === "bus11") {
      const m = meanOf(vals);
      const factors = {};
      for (const f of def.factors) {
        const items = f.items.filter((i) => p.included.includes(i));
        if (items.length) factors[f.key] = round(meanOf(items.map(at)), 2);
      }
      scores.bus11 = { score: round(((m - 1) / 4) * 100), mean: round(m, 2), factors, ...(p.adapted ? { adapted: true, items: p.included.length } : {}) };
    }
  }
  return scores;
}

// Cleans submitted answers ({ questionId: value }) against the questionnaire, and scores
// them. Unanswered questions are left out. The questions asked are stored with the answers,
// so later edits to the questionnaire do not change the record.
export function recordAnswers(doc, body = {}, by = "participant", questionnaireId = null) {
  const answers = {};
  for (const q of questionnaireForm(doc).questions) {
    const v = body[q.id];
    if (v === undefined || v === null || v === "") continue;
    if (q.type === "text") { if (text(v, 2000)) answers[q.id] = text(v, 2000); }
    else if (q.type === "yes_no") answers[q.id] = v === true || v === "yes" || v === "true";
    else if (q.type === "choice") { if (q.options.includes(String(v))) answers[q.id] = String(v); }
    else if (q.type === "multi") {
      const picked = [...new Set((Array.isArray(v) ? v : [v]).map(String).filter((x) => q.options.includes(x)))];
      if (picked.length) answers[q.id] = picked;
    } else {
      const n = Number(v);
      if (Number.isInteger(n) && n >= q.min && n <= q.max) answers[q.id] = n;
    }
  }
  if (!Object.keys(answers).length) return null;
  return { questionnaireId, title: doc.title, answers, scores: scoreAnswers(doc.questions, answers), questions: doc.questions, by, at: new Date().toISOString() };
}

// Records from before saved questionnaires (stage 5, first version): the same answers,
// keyed by question id, so results treat old and new alike.
export function normaliseRecord(r, fallbackId = null) {
  if (!r || r.questions) return r;
  const questions = [];
  const answers = {};
  for (const [k, def] of Object.entries(INSTRUMENTS)) {
    const list = r.answers?.[k];
    if (!Array.isArray(list)) continue;
    const removed = r.removed?.[k] ?? [];
    def.items.forEach((t, i) => {
      if (removed.includes(i)) return;
      questions.push({ id: itemId(k, i), kind: "item", source: k, index: i, text: r.asked?.[k]?.[i] ?? t });
      if (list[i] !== null && list[i] !== undefined) answers[itemId(k, i)] = list[i];
    });
  }
  for (const q of r.own ?? []) {
    const clean = sanitiseQuestion(q.id?.startsWith("q") ? q : { ...q, id: `q${q.id}` }, new Set(), 0);
    if (!clean) continue;
    questions.push(clean);
    const v = r.answers?.own?.[q.id];
    if (v !== undefined) answers[clean.id] = v;
  }
  return { questionnaireId: r.questionnaireId ?? fallbackId, title: r.title ?? "Questionnaire", answers, scores: scoreAnswers(questions, answers), questions, by: r.by, at: r.at };
}

// The first version kept one questionnaire per project (standard instruments plus own
// questions); it becomes a saved questionnaire.
export function fromOldSettings(old) {
  if (!old) return null;
  const questions = [];
  for (const k of old.instruments ?? []) {
    if (!INSTRUMENTS[k]) continue;
    const removed = old.removed?.[k] ?? [];
    INSTRUMENTS[k].items.forEach((t, i) => {
      if (!removed.includes(i)) questions.push({ kind: "item", source: k, index: i, text: old.wording?.[k]?.[i] ?? t });
    });
  }
  for (const o of old.own ?? []) questions.push({ ...o, id: /^q/.test(o.id ?? "") ? o.id : undefined });
  if (!questions.length) return null;
  return { doc: sanitiseQuestionnaire({ title: "Questionnaire", intro: old.intro, questions }), realUsers: old.realUsers !== false };
}

const ratingLabel = (q) => `rating ${q.min}–${q.max}${q.low || q.high ? ` (${q.min} = ${q.low || "lowest"}, ${q.max} = ${q.high || "highest"})` : ""}`;
export const answerLabel = (q) => (q.type === "rating" ? ratingLabel(q) : q.type === "choice" ? `one of: ${q.options.join(" / ")}` : q.type === "multi" ? `any of: ${q.options.join(" / ")}` : OWN_TYPES[q.type]);

// A simulated user fills in the questionnaire in character, after the conversation.
export async function answerInCharacter(claude, { model, effort = "low", persona, framework, goal, transcript, outcomeText, questionnaire, questionnaireId }) {
  const form = questionnaireForm(questionnaire);
  const properties = {};
  for (const q of form.questions) {
    if (q.type === "text") properties[q.id] = { type: "string" };
    else if (q.type === "yes_no") properties[q.id] = { type: "boolean" };
    else if (q.type === "choice") properties[q.id] = { type: "string", enum: q.options };
    else if (q.type === "multi") properties[q.id] = { type: "array", items: { type: "string", enum: q.options } };
    else properties[q.id] = { type: "integer", minimum: q.min, maximum: q.max };
  }
  const schema = { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
  const lines = form.questions.map((q) => `- ${q.id}: ${q.text} [${answerLabel(q)}]`);
  const prompt = `PERSONA\n${personaProfile(persona, framework)}\n\nYOUR GOAL\n${goal || "(none given)"}\n\nCONVERSATION\n${transcript}\n\nHOW IT ENDED\n${outcomeText}\n\nAfter the chat you are asked to fill in a short questionnaire about the chatbot. Answer every question as this persona honestly would, based on what actually happened in the conversation and on what matters to them. Do not try to be consistent for its own sake; answer each question on its own terms.\n\n${lines.join("\n")}`;
  const result = await claude.complete({ model, effort, system: SIMULATOR_SYSTEM, messages: [{ role: "user", content: prompt }], maxTokens: 1500, schema });
  return { ...result, record: result.json ? recordAnswers(questionnaire, result.json, "simulated", questionnaireId) : null };
}
