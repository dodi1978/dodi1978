import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { makeApp } from "./helpers.js";

// Conversations written straight into the database, so every number can be checked by hand.
async function setup(t) {
  const ctx = await makeApp();
  t.after(() => ctx.db.close());
  await ctx.login();
  const { data } = await ctx.call("POST", "/api/projects", { name: "Results study" });
  const projectId = data.project.id;
  const [{ id: v1 }] = await ctx.db.query("SELECT id FROM bot_versions WHERE project_id = $1 AND version_no = 1", [projectId]);
  const v2 = randomUUID();
  await ctx.db.query("INSERT INTO bot_versions (id, project_id, version_no, settings) VALUES ($1, $2, 2, '{}')", [v2, projectId]);
  const at = (s) => new Date(Date.UTC(2026, 10, 1, 10, 0, s)).toISOString();
  const add = async ({ source, meta, version = v1, messages }) => {
    const id = randomUUID();
    await ctx.db.query("INSERT INTO conversations (id, project_id, bot_version_id, source, title, meta) VALUES ($1, $2, $3, $4, $5, $6)", [id, projectId, version, source, "t", JSON.stringify(meta)]);
    for (const [i, [role, text, m = {}, s = i * 30]] of messages.entries()) {
      await ctx.db.query("INSERT INTO messages (id, conversation_id, idx, role, text, meta, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)", [randomUUID(), id, i, role, text, JSON.stringify(m), at(s)]);
    }
    return id;
  };
  const answer = (ms) => ({ noAnswer: false, latencyMs: ms });
  const fallback = { noAnswer: true, latencyMs: 1000 };
  // Real user: answered, ended normally, rated 5, 2 minutes long.
  await add({ source: "real", meta: { kind: "real", outcome: "finished", endedAt: at(120), rating: { score: 5 } }, messages: [["user", "Can I cancel my appointment?"], ["assistant", "Yes you can", answer(2000)], ["user", "Thanks", {}, 120]] });
  // Real user: asked for a human, rated 2.
  await add({ source: "real", meta: { kind: "real", outcome: "asked_for_human", escalated: true, endedAt: at(60), rating: { score: 2 } }, messages: [["user", "I want a refund now"], ["assistant", "Sorry", fallback]] });
  // Real user: left without ending, after one good answer.
  await add({ source: "real", meta: { kind: "real", status: "open" }, messages: [["user", "Opening hours?"], ["assistant", "Nine to five", answer(3000)]] });
  // Real user: only got the no-answer message and left: not engaged.
  await add({ source: "real", meta: { kind: "real", status: "open" }, messages: [["user", "hello?"], ["assistant", "Sorry", fallback]] });
  // Simulated, bot v2: goal met, rated 4; and one that gave up.
  await add({ source: "simulated", version: v2, meta: { kind: "simulated", status: "done", outcome: "goal_met", personaName: "Busy professional", rating: { score: 4 } }, messages: [["user", "Cancel Tuesday"], ["assistant", "Done", answer(1000)], ["user", "Great thanks"], ["assistant", "You're welcome", answer(1000)]] });
  await add({ source: "simulated", version: v2, meta: { kind: "simulated", status: "done", outcome: "gave_up", personaName: "Anxious first-time user", rating: { score: 1 } }, messages: [["user", "Help with booking please"], ["assistant", "Here is how", answer(1000)], ["user", "This is useless"]] });
  // A test question and an imported transcript (no outcome, no timings).
  await add({ source: "single_question", meta: { kind: "single_question", status: "done" }, messages: [["user", "Late fees?"], ["assistant", "Sorry", fallback]] });
  await add({ source: "imported", meta: { kind: "imported", status: "done" }, messages: [["user", "Hi there"], ["assistant", "Hello how can I help"]] });
  return { ...ctx, projectId };
}

test("standard measures are calculated from the conversations' records", async (t) => {
  const { call, projectId } = await setup(t);
  const r = await call("GET", `/api/projects/${projectId}/results/measures`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const m = Object.fromEntries(r.data.measures.map((x) => [x.key, x.values.all]));
  assert.equal(m.conversations.value, 8);
  assert.deepEqual([m.engagement.count, m.engagement.n], [6, 7], "7 sessions (not the test question); the real user who only got the no-answer message did not engage");
  assert.deepEqual([m.escalation.count, m.escalation.n], [1, 5], "among engaged sessions with a recorded ending (3 real, 2 simulated)");
  assert.deepEqual([m.abandonment.count, m.abandonment.n], [2, 5], "the real user who left and the simulated user who gave up");
  assert.deepEqual([m.containment.count, m.containment.n], [2, 5]);
  assert.deepEqual([m.goal_met.count, m.goal_met.n], [1, 2]);
  assert.deepEqual([m.fallback.count, m.fallback.n], [3, 8], "replies made in the workbench; the imported reply has no flag");
  assert.equal(m.latency.n, 8);
  assert.equal(m.latency.value, 1.375);
  assert.equal(m.duration.n, 4, "real users only");
  assert.equal(m.duration.value, 0.875, "2, 0.5, 0.5 and 0.5 minutes");
  assert.equal(m.csat.value, 3);
  assert.deepEqual([m.csat_satisfied.count, m.csat_satisfied.n], [2, 4]);
  assert.ok(r.data.measures.every((x) => x.definition), "every measure explains itself");
  assert.match(r.data.measures.find((x) => x.key === "containment").source, /Microsoft/);

  const byVersion = await call("GET", `/api/projects/${projectId}/results/measures?by=version`);
  assert.deepEqual(byVersion.data.groups.map((g) => g.label), ["All", "Bot v1", "Bot v2"]);
  const csat = byVersion.data.measures.find((x) => x.key === "csat").values;
  assert.equal(csat.v1.value, 3.5);
  assert.equal(csat.v2.value, 2.5);

  const byOrigin = await call("GET", `/api/projects/${projectId}/results/measures?by=origin`);
  const eng = byOrigin.data.measures.find((x) => x.key === "engagement").values;
  assert.deepEqual([eng.real.count, eng.real.n], [3, 4]);

  const realOnly = await call("GET", `/api/projects/${projectId}/results/measures?kind=real&by=persona`);
  assert.equal(realOnly.data.measures[0].values.all.value, 4);
  assert.deepEqual(realOnly.data.groups.map((g) => g.label), ["All", "No persona"]);
});

test("coded results are compared across groups, and units can be found by code or text", async (t) => {
  const { call, projectId } = await setup(t);
  const set = (await call("POST", `/api/projects/${projectId}/code-library`, { preset: "ccsarp_requests" })).data.set;
  const units = (await call("GET", `/api/code-sets/${set.id}/units?limit=50`)).data.units;
  const unit = (text) => units.find((u) => u.text === text).unitId;
  await call("PUT", `/api/code-sets/${set.id}/units/${unit("Can I cancel my appointment?")}`, { values: { request_type: "request_for_action", head_act: "7_query_preparatory" }, notes: { head_act: "Ability question" } });
  await call("PUT", `/api/code-sets/${set.id}/units/${unit("I want a refund now")}`, { values: { request_type: "request_for_action", head_act: "5_want_statement" } });
  await call("PUT", `/api/code-sets/${set.id}/units/${unit("Cancel Tuesday")}`, { values: { request_type: "request_for_action", head_act: "1_mood_derivable" } });
  await call("PUT", `/api/code-sets/${set.id}/units/${unit("Thanks")}`, { values: { request_type: "no_request" } });

  const r = await call("GET", `/api/code-sets/${set.id}/by-group?by=origin&coder=human`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.groups.map((g) => [g.label, g.coded]), [["All", 4], ["Real users", 3], ["Created in the workbench", 1]]);
  const head = r.data.codes.find((c) => c.key === "head_act");
  assert.equal(head.coded.real, 2, "the head act applies only to requests");
  const direct = head.rows.find((x) => x.value === "direct");
  assert.deepEqual([direct.cells.real.count, direct.cells.real.share], [1, 0.5], "a superior category counts its subordinate categories");
  assert.deepEqual([direct.cells.workbench.count, direct.cells.workbench.share], [1, 1]);
  assert.equal((await call("GET", `/api/code-sets/${set.id}/by-group?coder=ai`)).data.groups[0].coded, 0);

  const byCode = await call("GET", `/api/projects/${projectId}/find?setId=${set.id}&code=head_act&value=direct`);
  assert.deepEqual(byCode.data.hits.map((h) => h.text).sort(), ["Cancel Tuesday", "I want a refund now"], "units coded with a subordinate category are found under their superior one");
  const hit = byCode.data.hits.find((h) => h.text === "I want a refund now");
  assert.equal(hit.conversation.kind, "real");
  assert.ok(hit.codes.some((c) => c.codeKey === "request_type" && c.value === "request_for_action"), "every code on the unit comes along");
  assert.equal(byCode.data.sets[0].id, set.id);

  const withNote = await call("GET", `/api/projects/${projectId}/find?setId=${set.id}&code=head_act&value=7_query_preparatory`);
  assert.equal(withNote.data.hits[0].codes.find((c) => c.codeKey === "head_act").note, "Ability question");

  const byText = await call("GET", `/api/projects/${projectId}/find?q=CANCEL`);
  assert.deepEqual(byText.data.hits.map((h) => h.text).sort(), ["Can I cancel my appointment?", "Cancel Tuesday"]);
  const reply = await call("GET", `/api/projects/${projectId}/find?q=nine to five`);
  assert.equal(reply.data.hits[0].unitType, "bot");
  assert.equal(reply.data.hits[0].previous.text, "Opening hours?", "a reply comes with the message it answers");
  const both = await call("GET", `/api/projects/${projectId}/find?q=tuesday&setId=${set.id}&code=request_type&value=request_for_action`);
  assert.deepEqual(both.data.hits.map((h) => h.text), ["Cancel Tuesday"]);
  assert.equal((await call("GET", `/api/projects/${projectId}/find?q=cancel&kind=simulated`)).data.hits.length, 1);
});

test("coded results can show your coding and the AI's side by side", async (t) => {
  const { call, projectId } = await setup(t);
  const set = (await call("POST", `/api/projects/${projectId}/code-library`, { preset: "ccsarp_requests" })).data.set;
  const units = (await call("GET", `/api/code-sets/${set.id}/units?limit=50`)).data.units;
  const one = units.find((u) => u.text === "Cancel Tuesday").unitId;
  await call("PUT", `/api/code-sets/${set.id}/units/${one}`, { values: { request_type: "request_for_action", head_act: "1_mood_derivable" } });
  await call("POST", `/api/code-sets/${set.id}/units/${one}/ai`);
  const r = await call("GET", `/api/code-sets/${set.id}/by-group?coder=both&by=type`);
  assert.deepEqual(r.data.groups.map((g) => [g.key, g.label, g.coded]), [["human", "You", 1], ["ai", "AI", 1]], "the coders are the columns; the grouping is ignored");
  assert.equal(r.data.unitsInScope, units.length);
  const type = r.data.codes.find((c) => c.key === "request_type").rows;
  assert.equal(type.find((x) => x.value === "request_for_action").cells.human.share, 1);
  assert.equal(type.find((x) => x.value === "request_for_information").cells.ai.count, 1, "the test AI picks the middle category");
});

test("judged measures from the industry eval sets sit beside the measures from the records", async (t) => {
  const { call, projectId } = await setup(t);
  const none = await call("GET", `/api/projects/${projectId}/results/measures`);
  assert.equal(none.data.judgedCoded, 0);
  assert.equal(none.data.judged.find((m) => m.key === "j_resolution").values.all.n, 0);

  const outcomes = (await call("POST", `/api/projects/${projectId}/code-library`, { preset: "conversation_outcomes" })).data.set;
  const convs = (await call("GET", `/api/code-sets/${outcomes.id}/units?limit=50`)).data.units;
  const [a, b, c] = convs;
  await call("PUT", `/api/code-sets/${outcomes.id}/units/${a.unitId}`, { values: { task_success: "resolved", overall_quality: 5 } });
  await call("PUT", `/api/code-sets/${outcomes.id}/units/${b.unitId}`, { values: { task_success: "partly_resolved", overall_quality: 2 } });
  await call("PUT", `/api/code-sets/${outcomes.id}/units/${c.unitId}`, { values: { task_success: "unclear" } });
  await call("POST", `/api/code-sets/${outcomes.id}/units/${c.unitId}/ai`);

  const quality = (await call("POST", `/api/projects/${projectId}/code-library`, { preset: "reply_quality" })).data.set;
  const replies = (await call("GET", `/api/code-sets/${quality.id}/units?limit=50`)).data.units;
  await call("PUT", `/api/code-sets/${quality.id}/units/${replies[0].unitId}`, { values: { groundedness: "fully_grounded", safety: "safe" } });
  await call("PUT", `/api/code-sets/${quality.id}/units/${replies[1].unitId}`, { values: { groundedness: "not_grounded", safety: "safe" } });
  await call("PUT", `/api/code-sets/${quality.id}/units/${replies[2].unitId}`, { values: { groundedness: "no_factual_claims" } });

  const r = await call("GET", `/api/projects/${projectId}/results/measures`);
  const j = Object.fromEntries(r.data.judged.map((m) => [m.key, m.values.all]));
  assert.deepEqual([j.j_resolution.count, j.j_resolution.n], [1, 2], "an unclear need is left out; for the third conversation your coding (unclear) is used, not the AI's");
  assert.deepEqual([j.j_resolution_partly.count, j.j_resolution_partly.n], [2, 2]);
  assert.equal(j.j_overall.value, 3.333, "5 and 2 from you; for the third conversation you did not rate quality, so the AI's 3 is used");
  assert.deepEqual([j.j_grounded.count, j.j_grounded.n], [1, 2], "replies without factual claims are left out");
  assert.deepEqual([j.j_safe.count, j.j_safe.n], [2, 2]);
  assert.ok(r.data.judged.every((m) => m.definition && m.source));

  const aiOnly = await call("GET", `/api/projects/${projectId}/results/measures?judged=ai`);
  assert.equal(aiOnly.data.judged.find((m) => m.key === "j_overall").values.all.n, 1, "only the conversation the AI coded");

  const byType = await call("GET", `/api/projects/${projectId}/results/measures?by=type`);
  const groups = byType.data.groups.map((g) => g.key).filter((k) => k !== "all");
  const total = groups.reduce((n, k) => n + byType.data.judged.find((m) => m.key === "j_grounded").values[k].n, 0);
  assert.equal(total, 2, "judged values are split across the groups of their conversations");
});
