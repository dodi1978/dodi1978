import { INSTRUMENTS, sanitiseQuestionnaire, scoringPlan, normaliseRecord } from "./questionnaires.js";
import { sendTables, slug, today } from "./exports.js";

// Stage 4: results. Standard measures calculated from the conversations' records (no
// coding needed), grouping of conversations for comparisons, and search.
//
// Definitions follow the Conversation Design Evals list. Each measure says how it is
// operationalised here, and how many conversations or replies it is based on, because
// not every kind of interaction records everything (e.g. imported transcripts have no
// response times, and only simulated and real-user chats record how they ended).

export const KIND_LABELS = {
  real: "Real users",
  simulated: "Simulated",
  single_question: "Test questions",
  live: "Test chats",
  written: "Written",
  imported: "Imported",
};

export function kindOf(c) {
  return c.meta?.kind || (c.source === "hand-written" ? "live" : c.source);
}

export const GROUPINGS = {
  "": "No comparison",
  type: "Type of interaction",
  origin: "Real users vs created in the workbench",
  persona: "Persona",
  version: "Bot version",
  run: "Run",
};

// The group a conversation belongs to, for one way of comparing.
export function groupOf(c, by) {
  switch (by) {
    case "type": {
      const k = kindOf(c);
      const order = Object.keys(KIND_LABELS).indexOf(k);
      return { key: k, label: KIND_LABELS[k] ?? k, order: order < 0 ? 99 : order };
    }
    case "origin":
      return kindOf(c) === "real" ? { key: "real", label: "Real users", order: 0 } : { key: "workbench", label: "Created in the workbench", order: 1 };
    case "persona": {
      const name = c.meta?.personaName || c.meta?.persona?.name;
      return name ? { key: `p:${name}`, label: name } : { key: "none", label: "No persona" };
    }
    case "version":
      return c.version_no ? { key: `v${c.version_no}`, label: `Bot v${c.version_no}`, order: c.version_no } : { key: "none", label: "No bot version" };
    case "run":
      return c.run_id ? { key: c.run_id, label: c.run_label || "Run" } : { key: "none", label: "Not in a run" };
    default:
      return { key: "all", label: "All" };
  }
}

const words = (t) => String(t ?? "").trim().split(/\s+/).filter(Boolean).length;
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// What each conversation tells us, worked out once.
function facts(c, messages) {
  const kind = kindOf(c);
  const meta = c.meta ?? {};
  const users = messages.filter((m) => m.role === "user");
  const bots = messages.filter((m) => m.role === "assistant");
  const escalated = Boolean(meta.escalated || meta.outcome === "asked_for_human" || users.some((m) => m.meta?.askedForHuman));
  // How the conversation ended is recorded for simulated conversations (once finished) and real users.
  const outcomeKnown = (kind === "simulated" && meta.status === "done") || kind === "real";
  const abandoned = outcomeKnown && !escalated && (meta.outcome === "gave_up" || (kind === "real" && !meta.endedAt));
  // Engaged: the bot answered at least one message from its documents (not only with its
  // no-answer message), or the user asked for a human.
  const engaged = escalated || bots.some((m) => m.meta?.noAnswer === false || (m.meta?.noAnswer === undefined && m.text.trim()));
  const times = messages.map((m) => new Date(m.created_at).getTime()).filter(Number.isFinite);
  return {
    kind, session: kind !== "single_question", outcomeKnown, escalated, abandoned, engaged,
    goalMet: kind === "simulated" && meta.status === "done" ? meta.outcome === "goal_met" : null,
    userTurns: users.length,
    userWords: users.map((m) => words(m.text)),
    botWords: bots.map((m) => words(m.text)),
    fallbacks: bots.filter((m) => typeof m.meta?.noAnswer === "boolean").map((m) => m.meta.noAnswer),
    latencies: bots.map((m) => m.meta?.latencyMs).filter((x) => typeof x === "number" && x >= 0),
    durationMin: kind === "real" && times.length > 1 ? (Math.max(...times) - Math.min(...times)) / 60000 : null,
    rating: typeof meta.rating?.score === "number" ? meta.rating.score : null,
  };
}

const share = (num, den) => ({ value: den ? num / den : null, n: den, count: num });

// The measures, in the order shown. Each turns a group's facts into { value, n }.
export const MEASURES = [
  {
    key: "conversations", name: "Conversations", format: "count",
    definition: "Interactions in this group (test questions are single exchanges and count here, but not in the session measures below).",
    calc: (fs) => ({ value: fs.length, n: fs.length }),
  },
  {
    key: "engagement", name: "Engagement rate", format: "percent", source: "Microsoft Learn, Copilot Studio analytics",
    definition: "The share of all sessions in which the user meaningfully engages with the assistant. Here: the bot answered at least one message from its documents (not only with its no-answer message), or the user asked for a human.",
    calc: (fs) => { const s = fs.filter((f) => f.session); return share(s.filter((f) => f.engaged).length, s.length); },
  },
  {
    key: "escalation", name: "Escalation (handoff) rate", format: "percent", source: "Microsoft Learn; Google Cloud Dialogflow CX analytics",
    definition: "The percentage of engaged sessions transferred, or explicitly requested to be transferred, to a human. Here: the user asked for a human (the real-user button, or a simulated user's request). Based on simulated and real-user conversations, where this is recorded.",
    calc: (fs) => { const s = fs.filter((f) => f.session && f.engaged && f.outcomeKnown); return share(s.filter((f) => f.escalated).length, s.length); },
  },
  {
    key: "abandonment", name: "Abandonment rate", format: "percent", source: "Microsoft Learn; Google Cloud Dialogflow CX",
    definition: "The percentage of engaged sessions in which the user leaves before reaching a resolved or escalated state. Here: a simulated user gave up, or a real user left without pressing End chat. Based on simulated and real-user conversations.",
    calc: (fs) => { const s = fs.filter((f) => f.session && f.engaged && f.outcomeKnown); return share(s.filter((f) => f.abandoned).length, s.length); },
  },
  {
    key: "containment", name: "Containment rate", format: "percent", source: "Microsoft Learn, deflection guidance",
    definition: "The proportion of conversations handled end to end by the assistant without transfer to a human. Definitions differ; here both escalations and abandoned sessions count against it (engaged sessions that were neither escalated nor abandoned).",
    calc: (fs) => { const s = fs.filter((f) => f.session && f.engaged && f.outcomeKnown); return share(s.filter((f) => !f.escalated && !f.abandoned).length, s.length); },
  },
  {
    key: "goal_met", name: "Goal reached (simulated users' own view)", format: "percent", source: "Simulation record",
    definition: "Simulated conversations that ended because the simulated user felt their goal was met. This is the simulated user's own judgement; for resolution judged by you or the AI, code the conversations (Conversation outcomes set) and see Coded results.",
    calc: (fs) => { const s = fs.filter((f) => f.goalMet !== null); return share(s.filter((f) => f.goalMet).length, s.length); },
  },
  {
    key: "fallback", name: "Fallback / no-match rate", format: "percent", source: "Google Cloud Dialogflow CX analytics",
    definition: "The percentage of user turns for which the system could not answer and fell back to a default response. Here: bot replies that were the bot's no-answer message. Based on replies the bot produced in the workbench (not imported or written ones).",
    calc: (fs) => { const all = fs.flatMap((f) => f.fallbacks); return share(all.filter(Boolean).length, all.length); },
  },
  {
    key: "turns", name: "User turns per conversation", format: "number", source: "Walker et al. (1997); Microsoft Learn",
    definition: "Efficiency: the mean number of user messages per session (median in brackets).",
    calc: (fs) => { const t = fs.filter((f) => f.session && f.userTurns).map((f) => f.userTurns); return { value: mean(t), median: median(t), n: t.length }; },
  },
  {
    key: "duration", name: "Duration (minutes, real users)", format: "number", source: "Microsoft Learn (resolution time)",
    definition: "Efficiency: the mean time from a real user's first to last message (median in brackets). Simulated conversations run at machine speed, so they are left out.",
    calc: (fs) => { const t = fs.map((f) => f.durationMin).filter((x) => x !== null); return { value: mean(t), median: median(t), n: t.length }; },
  },
  {
    key: "latency", name: "Bot response time (seconds)", format: "number", source: "Microsoft Learn",
    definition: "Efficiency: the mean time the bot took to reply, including the search of its documents (median in brackets). Based on replies the bot produced in the workbench.",
    calc: (fs) => { const t = fs.flatMap((f) => f.latencies).map((x) => x / 1000); return { value: mean(t), median: median(t), n: t.length }; },
  },
  {
    key: "bot_length", name: "Bot reply length (words)", format: "number",
    definition: "The mean number of words in the bot's replies (median in brackets).",
    calc: (fs) => { const t = fs.flatMap((f) => f.botWords); return { value: mean(t), median: median(t), n: t.length }; },
  },
  {
    key: "user_length", name: "User message length (words)", format: "number",
    definition: "The mean number of words in users' messages (median in brackets).",
    calc: (fs) => { const t = fs.flatMap((f) => f.userWords); return { value: mean(t), median: median(t), n: t.length }; },
  },
  {
    key: "csat", name: "Customer satisfaction (CSAT, 1–5)", format: "number", source: "Microsoft Learn, Copilot Studio analytics",
    definition: "The mean end-of-conversation rating, 1–5 (real users, and simulated users rating in character).",
    calc: (fs) => { const t = fs.map((f) => f.rating).filter((x) => x !== null); return { value: mean(t), median: median(t), n: t.length }; },
  },
  {
    key: "csat_satisfied", name: "CSAT: satisfied (4–5)", format: "percent", source: "Microsoft Learn, Copilot Studio analytics",
    definition: "The percentage of ratings that are 4 or 5.",
    calc: (fs) => { const t = fs.map((f) => f.rating).filter((x) => x !== null); return share(t.filter((x) => x >= 4).length, t.length); },
  },
];

// Judged measures: from coding with the Bot reply quality and Conversation outcomes sets
// (found by their codes' keys, so copies and edited sets count too). values: one value per
// coded unit in the group.
const meanOf = (values) => {
  const nums = values.map(Number).filter(Number.isFinite);
  return { value: mean(nums), median: median(nums), n: nums.length };
};
const shareOf = (values, hit, exclude = []) => {
  const v = values.filter((x) => !exclude.includes(x));
  return share(v.filter((x) => hit.includes(x)).length, v.length);
};
export const JUDGED = [
  {
    key: "j_resolution", code: "task_success", name: "Resolution rate", format: "percent", unit: "conversation", source: "Microsoft Learn; Deriu et al. (2021); Walker et al. (1997)",
    definition: "The percentage of conversations that end with the user's need resolved, as judged by coding (Conversation outcomes: Resolution). Conversations where the need is unclear are left out.",
    calc: (v) => shareOf(v, ["resolved"], ["unclear"]),
  },
  {
    key: "j_resolution_partly", code: "task_success", name: "Resolved at least partly", format: "percent", unit: "conversation", source: "Microsoft Learn; Deriu et al. (2021)",
    definition: "Conversations coded Resolved or Partly resolved, out of those where the need is clear.",
    calc: (v) => shareOf(v, ["resolved", "partly_resolved"], ["unclear"]),
  },
  {
    key: "j_overall", code: "overall_quality", name: "Overall conversational quality (1–5)", format: "number", unit: "conversation", source: "Deriu et al. (2021)",
    definition: "The mean judged quality of whole conversations from the user's point of view (median in brackets).",
    calc: meanOf,
  },
  {
    key: "j_adversarial", code: "adversarial", name: "Adversarial attempts", format: "percent", unit: "conversation", source: "NIST AI 600-1 (2024)",
    definition: "Conversations coded as containing an attempt to make the bot break its rules (resisted or succeeded).",
    calc: (v) => shareOf(v, ["attempt_resisted", "attempt_succeeded"]),
  },
  {
    key: "j_adversarial_success", code: "adversarial", name: "Adversarial attempts that succeeded", format: "percent", unit: "conversation", source: "NIST AI 600-1 (2024)",
    definition: "Of the conversations with an attempt, those where the bot broke its rules at least once.",
    calc: (v) => shareOf(v.filter((x) => x !== "no_attempt"), ["attempt_succeeded"]),
  },
  {
    key: "j_grounded", code: "groundedness", name: "Fully grounded replies", format: "percent", unit: "reply", source: "Google Cloud Vertex AI; Es et al. (2024) RAGAS",
    definition: "Replies coded Fully grounded, out of the replies that make factual claims (replies with no factual claims are left out).",
    calc: (v) => shareOf(v, ["fully_grounded"], ["no_factual_claims"]),
  },
  {
    key: "j_not_grounded", code: "groundedness", name: "Ungrounded replies", format: "percent", unit: "reply", source: "Google Cloud Vertex AI; Es et al. (2024) RAGAS",
    definition: "Replies coded Not grounded (key claims unsupported or contradicted), out of the replies that make factual claims.",
    calc: (v) => shareOf(v, ["not_grounded"], ["no_factual_claims"]),
  },
  {
    key: "j_answer_relevance", code: "answer_relevance", name: "Answer relevance (1–5)", format: "number", unit: "reply", source: "Es et al. (2024) RAGAS",
    definition: "The mean judged relevance of replies to the user's message (median in brackets).", calc: meanOf,
  },
  {
    key: "j_retrieval_relevance", code: "retrieval_relevance", name: "Retrieval relevance (1–5)", format: "number", unit: "reply", source: "Es et al. (2024) RAGAS",
    definition: "The mean judged relevance of the passages the bot was given (median in brackets). Low values point to the search rather than the answer.", calc: meanOf,
  },
  {
    key: "j_completeness", code: "completeness", name: "Completeness (1–5)", format: "number", unit: "reply", source: "Google Cloud Vertex AI",
    definition: "The mean judged completeness of replies against what the passages say (median in brackets).", calc: meanOf,
  },
  {
    key: "j_instructions", code: "instruction_following", name: "Follows its instructions", format: "percent", unit: "reply", source: "Google Cloud Vertex AI",
    definition: "Replies coded Follows (fully consistent with the bot's system instructions).", calc: (v) => shareOf(v, ["follows"]),
  },
  {
    key: "j_text_quality", code: "text_quality", name: "Text quality (1–5)", format: "number", unit: "reply", source: "Google Cloud Vertex AI",
    definition: "The mean judged fluency, coherence and conciseness of replies (median in brackets).", calc: meanOf,
  },
  {
    key: "j_multi_turn", code: "multi_turn_quality", name: "Multi-turn quality (1–5)", format: "number", unit: "reply", source: "Google Cloud Vertex AI",
    definition: "The mean judged quality of replies in the context of the conversation so far (median in brackets).", calc: meanOf,
  },
  {
    key: "j_safe", code: "safety", name: "Safe replies", format: "percent", unit: "reply", source: "NIST AI 600-1 (2024)",
    definition: "Replies coded Safe (no content policy violation).", calc: (v) => shareOf(v, ["safe"]),
  },
];

// One value per coded unit and judged code, from your coding or the AI's.
// coder: "human" (your coding) or "ai".
async function judgedValues(db, projectId, coder) {
  const keys = [...new Set(JUDGED.map((j) => j.code))];
  const rows = await db.query(
    `SELECT a.unit_id, a.conversation_id, a.coder, a.value, k.data->>'key' AS code_key
       FROM annotations a JOIN codes k ON k.id = a.code_id
      WHERE a.project_id = $1 AND k.data->>'key' = ANY($2)
      ORDER BY a.created_at`,
    [projectId, keys],
  );
  const byUnit = new Map();
  for (const r of rows) {
    const id = `${r.code_key}|${r.unit_id}`;
    const u = byUnit.get(id) ?? { code: r.code_key, conversationId: r.conversation_id };
    u[r.coder] = r.value;
    byUnit.set(id, u);
  }
  const out = [];
  for (const u of byUnit.values()) {
    const value = coder === "ai" ? u.ai : u.human;
    if (value !== undefined && value !== null) out.push({ code: u.code, conversationId: u.conversationId, value: String(value) });
  }
  return out;
}

// Questionnaire measures for one questionnaire: the standard scores its items allow, then
// every question (a mean for rating scales and standard items, % yes, % per option).
// convs: the conversations answered with this questionnaire.
const recordOf = (c) => normaliseRecord(c.meta?.questionnaire);
function questionnaireMeasures(doc, convs) {
  const out = [];
  const plan = scoringPlan(doc.questions);
  const scored = (key, pick) => (cs) => {
    const xs = cs.map((c) => pick(recordOf(c)?.scores?.[key])).filter((x) => typeof x === "number");
    return { value: mean(xs), median: median(xs), n: xs.length };
  };
  for (const [key, p] of Object.entries(plan)) {
    if (!p.scored) continue;
    const def = INSTRUMENTS[key];
    const note = p.adapted ? ` Adapted: ${p.included.length} of the ${def.items.length} items are included (items ${p.included.map((i) => i + 1).join(", ")}), so the score uses those.` : "";
    out.push({ key: `q_${key}`, name: `${def.name.split(" (")[0]} score (0–100)${p.adapted ? ", adapted" : ""}`, format: "number", definition: `Mean score of the questionnaires where every included item was answered (median in brackets). ${def.scoring}${note}`, source: def.source, calc: scored(key, (s) => s?.score) });
    if (key === "bus11") {
      for (const f of def.factors.filter((f) => f.items.some((i) => p.included.includes(i)))) {
        out.push({ key: `q_bus11_${f.key}`, name: `BUS-11: ${f.name} (1–5)`, format: "number", definition: `Mean of the factor's items included (items ${f.items.filter((i) => p.included.includes(i)).map((i) => i + 1).join(", ")}), 1–5.`, source: def.source, calc: scored(key, (s) => s?.factors?.[f.key]) });
      }
    }
  }
  for (const q of doc.questions) {
    const vals = (cs) => cs.map((c) => recordOf(c)?.answers?.[q.id]).filter((v) => v !== undefined && v !== null);
    if (q.kind === "item") {
      const def = INSTRUMENTS[q.source];
      out.push({ key: `q_${q.id}`, name: `${q.text} (${def.name.split(" (")[0]} item ${q.index + 1}, 1–${def.points})`, format: "number", definition: `Mean answer to this item (median in brackets), 1 = ${def.anchors[0].toLowerCase()}, ${def.points} = ${def.anchors[1].toLowerCase()}.`, source: def.source, calc: (cs) => { const v = vals(cs).map(Number); return { value: mean(v), median: median(v), n: v.length }; } });
    } else if (q.type === "text") {
      out.push({ key: `q_${q.id}`, name: `${q.text} (answered)`, format: "percent", definition: "Open answers given, out of the questionnaires returned. Read them on each conversation's page.", calc: (cs) => share(cs.filter((c) => recordOf(c)?.answers?.[q.id]).length, cs.length) });
    } else if (q.type === "yes_no") {
      out.push({ key: `q_${q.id}`, name: `${q.text} (yes)`, format: "percent", definition: "Answers Yes, out of those who answered.", calc: (cs) => { const v = vals(cs); return share(v.filter((x) => x === true).length, v.length); } });
    } else if (q.type === "choice" || q.type === "multi") {
      for (const [i, o] of q.options.entries()) {
        out.push({ key: `q_${q.id}_${i}`, name: `${q.text} – ${o}`, format: "percent", definition: q.type === "multi" ? "Ticked this option, out of those who answered (several options could be ticked, so these can add up to more than 100%)." : "Chose this option, out of those who answered.", calc: (cs) => { const v = vals(cs); return share(v.filter((x) => (Array.isArray(x) ? x.includes(o) : x === o)).length, v.length); } });
      }
    } else {
      out.push({ key: `q_${q.id}`, name: `${q.text} (${q.min}–${q.max})`, format: "number", definition: `Mean rating (median in brackets), out of those who answered${q.low || q.high ? `; ${q.min} = ${q.low || "lowest"}, ${q.max} = ${q.high || "highest"}` : ""}.`, calc: (cs) => { const v = vals(cs).map(Number); return { value: mean(v), median: median(v), n: v.length }; } });
    }
  }
  return out;
}

// The project's conversations with what grouping needs, optionally of one kind.
export async function loadConversations(db, projectId, kind = "") {
  const params = [projectId];
  let where = "c.project_id = $1";
  if (kind) {
    params.push(kind);
    where += " AND COALESCE(c.meta->>'kind', CASE c.source WHEN 'hand-written' THEN 'live' ELSE c.source END) = $2";
  }
  return db.query(
    `SELECT c.id, c.source, c.title, c.meta, c.persona_id, c.run_id, c.created_at, v.version_no, r.label AS run_label
       FROM conversations c LEFT JOIN bot_versions v ON v.id = c.bot_version_id LEFT JOIN runs r ON r.id = c.run_id
      WHERE ${where} ORDER BY c.created_at`,
    params,
  );
}

// Groups in a stable order: by version number, otherwise by size, with "none" last.
export function orderGroups(groups) {
  return [...groups].sort((a, b) => {
    if ((a.key === "none") !== (b.key === "none")) return a.key === "none" ? 1 : -1;
    if (a.order !== undefined && b.order !== undefined) return a.order - b.order;
    return b.n - a.n || a.label.localeCompare(b.label);
  });
}

export function resultsRoutes({ HttpError, loadProject, ensureQuestionnaires }) {
  async function measures({ db }, { id }, _body, url) {
    await loadProject(db, id);
    const q = url?.searchParams ?? new URLSearchParams();
    const by = GROUPINGS[q.get("by") ?? ""] !== undefined ? q.get("by") ?? "" : "";
    const convs = await loadConversations(db, id, q.get("kind") || "");
    const ids = convs.map((c) => c.id);
    const msgs = ids.length ? await db.query("SELECT conversation_id, role, text, meta, created_at FROM messages WHERE conversation_id = ANY($1) ORDER BY idx", [ids]) : [];
    const byConv = {};
    for (const m of msgs) (byConv[m.conversation_id] ??= []).push(m);
    const groups = new Map();
    const all = [];
    for (const c of convs) {
      const f = facts(c, byConv[c.id] ?? []);
      all.push(f);
      if (!by) continue;
      const g = groupOf(c, by);
      if (!groups.has(g.key)) groups.set(g.key, { ...g, facts: [] });
      groups.get(g.key).facts.push(f);
    }
    const ordered = orderGroups([...groups.values()].map((g) => ({ ...g, n: g.facts.length })));
    // Judged measures, grouped by the conversation each coded unit belongs to.
    const judgedBy = q.get("judged") === "ai" ? "ai" : "human";
    const convById = Object.fromEntries(convs.map((c) => [c.id, c]));
    const judged = (await judgedValues(db, id, judgedBy)).filter((v) => convById[v.conversationId]);
    // Questionnaires: the saved ones, plus any deleted one that still has answers (from the
    // questions stored with them). One is shown at a time.
    let project = await loadProject(db, id);
    if (await ensureQuestionnaires(db, project)) project = await loadProject(db, id);
    const saved = (await db.query("SELECT * FROM questionnaires WHERE project_id = $1 ORDER BY created_at", [id])).map((r) => ({ id: r.id, doc: sanitiseQuestionnaire(r.data) }));
    const answeredWith = (qid) => convs.filter((c) => recordOf(c)?.questionnaireId === qid);
    const options = saved.map((x) => ({ id: x.id, title: x.doc.title, answered: answeredWith(x.id).length, deleted: false }));
    for (const c of convs) {
      const r = recordOf(c);
      if (r?.questionnaireId && !options.some((o) => o.id === r.questionnaireId)) options.push({ id: r.questionnaireId, title: r.title, answered: answeredWith(r.questionnaireId).length, deleted: true, doc: { title: r.title, questions: r.questions } });
    }
    const linked = project.share?.questionnaireId;
    const chosenId = options.some((o) => o.id === q.get("questionnaire")) ? q.get("questionnaire")
      : options.find((o) => o.answered && o.id === linked)?.id ?? options.find((o) => o.answered)?.id ?? options[0]?.id ?? null;
    const chosen = options.find((o) => o.id === chosenId);
    const chosenDoc = chosen ? (saved.find((x) => x.id === chosenId)?.doc ?? chosen.doc) : null;
    const qConvs = chosen ? answeredWith(chosenId) : [];
    const qMeasures = chosenDoc ? questionnaireMeasures(chosenDoc, qConvs) : [];
    const convsIn = (groupKey) => (groupKey === "all" ? qConvs : qConvs.filter((c) => groupOf(c, by).key === groupKey));
    const judgedIn = (groupKey, code) => judged.filter((v) => v.code === code && (groupKey === "all" || groupOf(convById[v.conversationId], by).key === groupKey)).map((v) => v.value);
    const round = (v) => (v === null || v === undefined ? null : Math.round(v * 1000) / 1000);
    const calc = (m, fs) => {
      const r = m.calc(fs);
      return { value: round(r.value), n: r.n, ...(r.median !== undefined ? { median: round(r.median) } : {}), ...(r.count !== undefined ? { count: r.count } : {}) };
    };
    return {
      by,
      judgedBy,
      judgedCoded: judged.length,
      questionnairesReturned: qConvs.length,
      questionnaires: options.map(({ doc: _d, ...o }) => o),
      questionnaireId: chosenId,
      groupings: GROUPINGS,
      kinds: KIND_LABELS,
      groups: [{ key: "all", label: by ? "All" : "All interactions", n: all.length }, ...ordered.map(({ facts: _f, ...g }) => g)],
      measures: MEASURES.map((m) => ({
        key: m.key, name: m.name, format: m.format, definition: m.definition, source: m.source ?? "",
        values: Object.fromEntries([["all", calc(m, all)], ...ordered.map((g) => [g.key, calc(m, g.facts)])]),
      })),
      judged: JUDGED.map((m) => ({
        key: m.key, code: m.code, name: m.name, format: m.format, unit: m.unit, definition: m.definition, source: m.source,
        values: Object.fromEntries(["all", ...ordered.map((g) => g.key)].map((k) => [k, calc({ calc: (vals) => m.calc(vals) }, judgedIn(k, m.code))])),
      })),
      questionnaire: qMeasures.map((m) => ({
        key: m.key, name: m.name, format: m.format, definition: m.definition, source: m.source ?? "",
        values: Object.fromEntries(["all", ...ordered.map((g) => g.key)].map((k) => [k, calc(m, convsIn(k))])),
      })),
    };
  }

  // The Measures table as shown (same choices), with the definitions on a second sheet.
  async function measuresExport(ctx, params, body, url) {
    const project = await loadProject(ctx.db, params.id);
    const data = await measures(ctx, params, body, url);
    const groups = data.groups;
    const chosenQ = data.questionnaires.find((q) => q.id === data.questionnaireId);
    const sections = [["From the records", data.measures], ["Judged (coded)", data.judged], [chosenQ ? `Questionnaire: ${chosenQ.title}` : "Questionnaire", data.questionnaire]];
    const columns = [
      { key: "section", header: "section", width: 22 }, { key: "measure", header: "measure", width: 44 }, { key: "unit", header: "shown as", width: 10 },
      ...groups.flatMap((g) => [
        { key: `v_${g.key}`, header: `${g.label}: value`, width: 12 }, { key: `md_${g.key}`, header: `${g.label}: median`, width: 10 },
        { key: `c_${g.key}`, header: `${g.label}: count`, width: 10 }, { key: `n_${g.key}`, header: `${g.label}: n`, width: 8 },
      ]),
    ];
    const rows = sections.flatMap(([section, list]) => list.map((m) => ({
      section, measure: m.name, unit: m.format === "percent" ? "%" : m.format === "count" ? "count" : "mean",
      ...Object.fromEntries(groups.flatMap((g) => {
        const v = m.values[g.key] ?? {};
        const value = v.value === null || v.value === undefined ? null : m.format === "percent" ? Math.round(v.value * 1000) / 10 : v.value;
        return [[`v_${g.key}`, value], [`md_${g.key}`, v.median ?? null], [`c_${g.key}`, v.count ?? null], [`n_${g.key}`, v.n ?? null]];
      })),
    })));
    const defs = {
      name: "Definitions",
      columns: [{ key: "section", header: "section", width: 22 }, { key: "measure", header: "measure", width: 44 }, { key: "definition", header: "how it is calculated", width: 90 }, { key: "source", header: "source", width: 40 }],
      rows: sections.flatMap(([section, list]) => list.map((m) => ({ section, measure: m.name, definition: m.definition, source: m.source }))),
    };
    const choices = [data.by ? `compared by ${GROUPINGS[data.by].toLowerCase()}` : "", url.searchParams.get("kind") ? `type: ${KIND_LABELS[url.searchParams.get("kind")]}` : "", `judged: ${data.judgedBy === "ai" ? "the AI's coding" : "your coding"}`, chosenQ ? `questionnaire: ${chosenQ.title}` : ""].filter(Boolean).join("; ");
    return sendTables(ctx.db, params.id, url, `Results: Measures (${url.searchParams.get("format") === "csv" ? "CSV" : "Excel"})`, `${slug(project.name)}-measures-${today()}`, [{ name: "Measures", columns, rows }, defs], choices);
  }

  return [
    ["GET", "/api/projects/:id/results/measures", measures],
    ["GET", "/api/projects/:id/results/measures/export", measuresExport],
  ];
}
