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

export function resultsRoutes({ HttpError, loadProject }) {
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
    const round = (v) => (v === null || v === undefined ? null : Math.round(v * 1000) / 1000);
    const calc = (m, fs) => {
      const r = m.calc(fs);
      return { value: round(r.value), n: r.n, ...(r.median !== undefined ? { median: round(r.median) } : {}), ...(r.count !== undefined ? { count: r.count } : {}) };
    };
    return {
      by,
      groupings: GROUPINGS,
      kinds: KIND_LABELS,
      groups: [{ key: "all", label: by ? "All" : "All interactions", n: all.length }, ...ordered.map(({ facts: _f, ...g }) => g)],
      measures: MEASURES.map((m) => ({
        key: m.key, name: m.name, format: m.format, definition: m.definition, source: m.source ?? "",
        values: Object.fromEntries([["all", calc(m, all)], ...ordered.map((g) => [g.key, calc(m, g.facts)])]),
      })),
    };
  }

  return [
    ["GET", "/api/projects/:id/results/measures", measures],
  ];
}
