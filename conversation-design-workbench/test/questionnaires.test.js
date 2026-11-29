import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp, fakeClaude } from "./helpers.js";
import { scoreAnswers, sanitiseQuestionnaire, recordAnswers, scoringPlan, instrumentQuestions, INSTRUMENTS, normaliseRecord } from "../src/questionnaires.js";

const answersFor = (source, values) => Object.fromEntries(values.map((v, i) => [`${source}_${i + 1}`, v]));

test("standard questionnaires are scored as published, from the items included", () => {
  const sus = instrumentQuestions("sus");
  assert.equal(scoreAnswers(sus, answersFor("sus", [3, 3, 3, 3, 3, 3, 3, 3, 3, 3])).sus.score, 50);
  assert.equal(scoreAnswers(sus, answersFor("sus", [5, 1, 5, 1, 5, 1, 5, 1, 5, 1])).sus.score, 100, "odd items positive, even items negative");
  assert.equal(scoreAnswers(sus, answersFor("sus", [1, 5, 1, 5, 1, 5, 1, 5, 1, 5])).sus.score, 0);
  assert.equal(scoreAnswers(sus, answersFor("sus", [3, 3, 3])).sus, undefined, "not every item answered: no score");
  const umux = instrumentQuestions("umux_lite");
  assert.equal(scoreAnswers(umux, answersFor("umux_lite", [7, 7])).umux_lite.score, 100);
  assert.equal(scoreAnswers(umux, answersFor("umux_lite", [4, 4])).umux_lite.score, 50);
  const bus = scoreAnswers(instrumentQuestions("bus11"), answersFor("bus11", [5, 5, 4, 4, 4, 3, 3, 3, 3, 1, 5])).bus11;
  assert.equal(bus.mean, 3.64);
  assert.equal(bus.score, 65.9);
  assert.deepEqual(bus.factors, { accessibility: 5, functions: 4, conversation: 3, privacy: 1, time: 5 });

  // A personalised selection: three SUS items, two BUS-11 items, one UMUX-LITE item.
  const mixed = [...instrumentQuestions("sus").slice(0, 3), instrumentQuestions("bus11")[2], instrumentQuestions("bus11")[10], instrumentQuestions("umux_lite")[1]];
  const plan = scoringPlan(mixed);
  assert.deepEqual([plan.sus.scored, plan.umux_lite.scored, plan.bus11.scored, plan.bus11.adapted], [false, false, true, true]);
  const s = scoreAnswers(mixed, { sus_1: 4, sus_2: 2, sus_3: 4, bus11_3: 4, bus11_11: 2, umux_lite_2: 6 });
  assert.deepEqual(Object.keys(s), ["bus11"], "SUS and UMUX-LITE need every item; BUS-11 is scored on the items included");
  assert.deepEqual([s.bus11.mean, s.bus11.adapted, s.bus11.items], [3, true, 2]);
  assert.deepEqual(s.bus11.factors, { functions: 4, time: 2 });
});

test("a questionnaire mixes single items and own questions of every type", () => {
  const doc = sanitiseQuestionnaire({
    title: "Pilot questionnaire",
    questions: [
      { kind: "item", source: "sus", index: 2, text: "I thought the chatbot was easy to use." },
      { kind: "item", source: "sus", index: 2 },
      { kind: "item", source: "bus11", index: 99 },
      { type: "rating", text: "How warm was the chatbot?", min: 1, max: 10, low: "Cold", high: "Warm" },
      { type: "multi", text: "What did you use it for?", options: ["Booking", "Cancelling", "Booking", ""] },
      { type: "choice", text: "Only one option", options: ["One"] },
      { type: "yes_no", text: "Would you use it again?" },
      { type: "text", text: "Anything else?" },
      { type: "likert7", text: "Older type" },
    ],
  });
  assert.equal(doc.title, "Pilot questionnaire");
  assert.deepEqual(doc.questions.map((q) => q.id), ["sus_3", "q1", "q2", "q3", "q4", "q5"], "each item at most once; impossible items and incomplete questions are dropped");
  assert.equal(doc.questions[0].text, "I thought the chatbot was easy to use.", "items can be reworded");
  assert.deepEqual(doc.questions[2].options, ["Booking", "Cancelling"]);
  assert.deepEqual([doc.questions[5].type, doc.questions[5].max], ["rating", 7], "older question types become rating scales");
  const again = sanitiseQuestionnaire({ ...doc, questions: [...doc.questions, { type: "yes_no", text: "New one" }] });
  assert.deepEqual(again.questions.map((q) => q.id).slice(-2), ["q5", "q6"], "existing ids are kept; new questions get the next number");
  const r = recordAnswers(doc, { sus_3: 5, q1: 9, q2: ["Cancelling", "Nonsense"], q3: "yes", q4: "  ", q5: 9 }, "participant", "abc");
  assert.deepEqual(r.answers, { sus_3: 5, q1: 9, q2: ["Cancelling"], q3: true }, "out-of-range and empty answers are dropped");
  assert.equal(r.questionnaireId, "abc");
  assert.equal(r.title, "Pilot questionnaire");
  assert.equal(r.questions.length, 6, "the questions asked are kept with the answers");
  assert.equal(recordAnswers(doc, {}), null);
});

test("answers from the first version are read in the new form", () => {
  const old = { answers: { sus: [4, 2, 4, 2, 4, 2, 4, 2, 4, 2], own: { q1: true } }, own: [{ id: "q1", text: "Again?", type: "yes_no" }], asked: { sus: INSTRUMENTS.sus.items }, scores: { sus: { score: 75 } }, by: "participant" };
  const r = normaliseRecord(old, "qid");
  assert.equal(r.questionnaireId, "qid");
  assert.equal(r.answers.sus_1, 4);
  assert.equal(r.answers.q1, true);
  assert.equal(r.scores.sus.score, 75);
});

async function setup(t, claude = fakeClaude(() => "You can cancel up to 24 hours before.")) {
  const ctx = await makeApp({ claude });
  t.after(() => ctx.db.close());
  await ctx.login();
  const { data } = await ctx.call("POST", "/api/projects", { name: "Clinic bot" });
  const projectId = data.project.id;
  await ctx.call("POST", `/api/projects/${projectId}/documents`, { title: "Guide", text: "You can cancel up to 24 hours before." });
  return { ...ctx, claude, projectId };
}

test("questionnaires are saved under a title, linked to the chat, and answered by real users", async (t) => {
  const { call, projectId } = await setup(t);
  const pub = (method, path, body) => call(method, path, body, { auth: false });
  assert.deepEqual((await call("GET", `/api/projects/${projectId}/questionnaires`)).data.questionnaires, []);
  const full = (await call("POST", `/api/projects/${projectId}/questionnaires`, { title: "Standard UMUX-LITE", from: ["umux_lite"] })).data.questionnaire;
  assert.deepEqual(full.questions.map((q) => q.id), ["umux_lite_1", "umux_lite_2"]);
  assert.equal(full.plan.umux_lite.scored, true);
  const own = (await call("POST", `/api/projects/${projectId}/questionnaires`, { title: "My selection" })).data.questionnaire;
  const saved = await call("PUT", `/api/questionnaires/${own.id}`, { questions: [
    { kind: "item", source: "bus11", index: 3 }, { kind: "item", source: "sus", index: 0, text: "I think that I would like to use this chatbot frequently." },
    { type: "rating", text: "How warm did the chatbot feel?", min: 0, max: 10 },
  ] });
  assert.equal(saved.data.questionnaire.questions.length, 3);
  const copy = (await call("POST", `/api/questionnaires/${own.id}/duplicate`)).data.questionnaire;
  assert.equal(copy.title, "My selection (copy)");
  assert.equal((await call("GET", `/api/projects/${projectId}/questionnaires`)).data.questionnaires.length, 3);

  // Link "My selection" to the shared chat.
  const token = (await call("PUT", `/api/projects/${projectId}/share`, { share: { enabled: true, requireConsent: false, questionnaireId: own.id } })).data.share.token;
  const config = (await pub("GET", `/api/public/${token}`)).data;
  assert.equal(config.questionnaire.title, "My selection");
  assert.deepEqual(config.questionnaire.questions.map((q) => [q.id, q.type, q.min, q.max]), [["bus11_4", "rating", 1, 5], ["sus_1", "rating", 1, 5], ["q1", "rating", 0, 10]]);
  assert.equal(config.questionnaire.questions[1].text, "I think that I would like to use this chatbot frequently.");

  const { conversationId, key } = (await pub("POST", `/api/public/${token}/start`, {})).data;
  await pub("POST", `/api/public/${token}/chat/${conversationId}/messages`, { key, text: "Can I cancel?" });
  await pub("POST", `/api/public/${token}/chat/${conversationId}/end`, { key, reason: "finished", rating: 4 });
  assert.equal((await pub("POST", `/api/public/${token}/chat/${conversationId}/questionnaire`, { key: "wrong", answers: {} })).status, 403);
  assert.equal((await pub("POST", `/api/public/${token}/chat/${conversationId}/questionnaire`, { key, answers: {} })).status, 400);
  assert.equal((await pub("POST", `/api/public/${token}/chat/${conversationId}/questionnaire`, { key, answers: { bus11_4: 4, sus_1: 5, q1: 8 } })).status, 200);
  const meta = (await call("GET", `/api/conversations/${conversationId}`)).data.conversation.meta;
  assert.equal(meta.questionnaire.questionnaireId, own.id);
  assert.equal(meta.questionnaire.scores.bus11.adapted, true);

  // Interactions can be filtered by questionnaire; results show one questionnaire at a time.
  assert.equal((await call("GET", `/api/projects/${projectId}/conversations?questionnaireId=${own.id}`)).data.conversations.length, 1);
  assert.equal((await call("GET", `/api/projects/${projectId}/conversations?questionnaireId=${full.id}`)).data.conversations.length, 0);
  const m = (await call("GET", `/api/projects/${projectId}/results/measures`)).data;
  assert.equal(m.questionnaireId, own.id, "by default the questionnaire with answers, linked to the chat");
  assert.deepEqual(m.questionnaires.map((x) => [x.title, x.answered]), [["Standard UMUX-LITE", 0], ["My selection", 1], ["My selection (copy)", 0]]);
  const rows = Object.fromEntries(m.questionnaire.map((x) => [x.key, x]));
  assert.equal(rows.q_bus11.values.all.value, 75);
  assert.match(rows.q_bus11.name, /adapted/);
  assert.equal(rows.q_sus, undefined, "one SUS item: no SUS score");
  assert.equal(rows.q_sus_1.values.all.value, 5, "every item has its own mean");
  assert.equal(rows.q_q1.values.all.value, 8);
  const other = (await call("GET", `/api/projects/${projectId}/results/measures?questionnaire=${full.id}`)).data;
  assert.equal(other.questionnaireId, full.id);
  assert.equal(other.questionnairesReturned, 0);

  // Deleting the linked questionnaire unlinks it from the chat; its answers stay in the results.
  await call("DELETE", `/api/questionnaires/${own.id}`);
  assert.equal((await call("GET", `/api/projects/${projectId}/share`)).data.share.questionnaireId, null);
  assert.equal((await pub("GET", `/api/public/${token}`)).data.questionnaire, null);
  const after = (await call("GET", `/api/projects/${projectId}/results/measures?questionnaire=${own.id}`)).data;
  assert.equal(after.questionnaires.find((x) => x.id === own.id).deleted, true);
  assert.equal(after.questionnaire.find((x) => x.key === "q_q1").values.all.value, 8);
});

test("simulated users answer the questionnaire chosen for the run, in character", async (t) => {
  const claude = fakeClaude();
  const { call, projectId } = await setup(t, claude);
  const p = (await call("POST", `/api/projects/${projectId}/personas`, { name: "Calm member", description: "A library member." })).data.persona;
  const empty = (await call("POST", `/api/projects/${projectId}/questionnaires`, { title: "Empty" })).data.questionnaire;
  assert.equal((await call("POST", `/api/projects/${projectId}/runs`, { kind: "simulated", personaIds: [p.id], count: 1, maxTurns: 2, questionnaireId: empty.id })).status, 400);
  const qn = (await call("POST", `/api/projects/${projectId}/questionnaires`, { title: "BUS-11 without finding", questions: [...instrumentQuestions("bus11").slice(2), { type: "multi", text: "What did you use it for?", options: ["Booking", "Cancelling"] }] })).data.questionnaire;
  const run = await call("POST", `/api/projects/${projectId}/runs`, { kind: "simulated", personaIds: [p.id], count: 1, minTurns: 1, maxTurns: 2, questionnaireId: qn.id });
  assert.equal(run.status, 200, JSON.stringify(run.data));
  const id = run.data.conversationIds[0];
  for (let i = 0; i < 20; i++) if ((await call("POST", `/api/conversations/${id}/step`)).data.done) break;
  const meta = (await call("GET", `/api/conversations/${id}`)).data.conversation.meta;
  assert.equal(meta.questionnaire.by, "simulated");
  assert.equal(meta.questionnaire.questionnaireId, qn.id);
  assert.equal(meta.questionnaire.scores.bus11.items, 9);
  assert.deepEqual(meta.questionnaire.answers.q1, ["Booking"]);
  assert.equal(meta.askQuestionnaire, undefined);
  const prompt = claude.calls.at(-1).messages[0].content;
  assert.match(prompt, /Calm member[\s\S]*fill in a short questionnaire[\s\S]*bus11_4: The chatbot was able to keep track of context/);
  assert.doesNotMatch(prompt, /easily detectable/);
});

test("the single questionnaire of the first version becomes a saved questionnaire", async (t) => {
  const { call, projectId, db } = await setup(t);
  const token = (await call("PUT", `/api/projects/${projectId}/share`, { share: { enabled: true, requireConsent: false } })).data.share.token;
  const { conversationId } = (await call("POST", `/api/public/${token}/start`, {}, { auth: false })).data;
  const [conv] = await db.query("SELECT meta FROM conversations WHERE id = $1", [conversationId]);
  await db.query("UPDATE conversations SET meta = $2 WHERE id = $1", [conversationId, JSON.stringify({ ...conv.meta, questionnaire: { answers: { umux_lite: [6, 6] }, scores: { umux_lite: { score: 83.3 } }, by: "participant" } })]);
  await db.query("UPDATE projects SET questionnaire = $2 WHERE id = $1", [projectId, JSON.stringify({ instruments: ["umux_lite"], own: [{ id: "q1", text: "Again?", type: "yes_no" }], intro: "Hi", realUsers: true })]);
  const list = (await call("GET", `/api/projects/${projectId}/questionnaires`)).data.questionnaires;
  assert.equal(list.length, 1);
  assert.equal(list[0].title, "Questionnaire");
  assert.deepEqual(list[0].questions.map((q) => q.id), ["umux_lite_1", "umux_lite_2", "q1"]);
  assert.equal(list[0].forRealUsers, true, "linked to the shared chat, as before");
  assert.equal(list[0].answered, 1, "earlier answers are linked to it");
  assert.equal((await call("GET", `/api/projects/${projectId}/questionnaires`)).data.questionnaires.length, 1, "moved only once");
});
