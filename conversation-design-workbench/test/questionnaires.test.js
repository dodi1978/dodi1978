import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp, fakeClaude } from "./helpers.js";
import { scoreInstrument, sanitiseQuestionnaire, recordAnswers, INSTRUMENTS } from "../src/questionnaires.js";

test("questionnaires are scored as published", () => {
  assert.equal(scoreInstrument("sus", [3, 3, 3, 3, 3, 3, 3, 3, 3, 3]).score, 50);
  assert.equal(scoreInstrument("sus", [5, 1, 5, 1, 5, 1, 5, 1, 5, 1]).score, 100, "odd items positive, even items negative");
  assert.equal(scoreInstrument("sus", [1, 5, 1, 5, 1, 5, 1, 5, 1, 5]).score, 0);
  assert.equal(scoreInstrument("sus", [3, 3, 3]), null, "incomplete: no score");
  assert.equal(scoreInstrument("umux_lite", [7, 7]).score, 100);
  assert.equal(scoreInstrument("umux_lite", [4, 4]).score, 50);
  assert.equal(scoreInstrument("umux_lite", [8, 4]), null, "out of range");
  const bus = scoreInstrument("bus11", [5, 5, 4, 4, 4, 3, 3, 3, 3, 1, 5]);
  assert.equal(bus.mean, 3.64);
  assert.equal(bus.score, 65.9);
  assert.deepEqual(bus.factors, { accessibility: 5, functions: 4, conversation: 3, privacy: 1, time: 5 });
  assert.equal(INSTRUMENTS.bus11.items.length, 11);
  assert.equal(INSTRUMENTS.sus.items.length, 10);
});

test("questionnaire settings are cleaned, and answers kept with the wording asked", () => {
  const q = sanitiseQuestionnaire({
    instruments: ["sus", "nonsense", "umux_lite"],
    wording: { sus: INSTRUMENTS.sus.items.map((t) => t.replace(/system/g, "chatbot")), umux_lite: ["only one"] },
    own: [{ text: "Would you use it again?", type: "yes_no" }, { text: "Which device?", type: "choice", options: ["Phone", "Laptop"] }, { text: "Bad choice", type: "choice", options: ["One"] }, { text: "" }],
  });
  assert.deepEqual(q.instruments, ["sus", "umux_lite"]);
  assert.match(q.wording.sus[0], /use this chatbot frequently/);
  assert.equal(q.wording.umux_lite, undefined, "wording must have every item");
  assert.deepEqual(q.own.map((o) => [o.id, o.type]), [["q1", "yes_no"], ["q2", "choice"]]);
  const r = recordAnswers(q, { sus: [4, 2, 4, 2, 4, 2, 4, 2, 4, 2], umux_lite: [6], own: { q1: "yes", q2: "Tablet" } });
  assert.equal(r.scores.sus.score, 75);
  assert.equal(r.scores.umux_lite, undefined, "partial answers are kept but not scored");
  assert.deepEqual(r.answers.umux_lite, [6, null]);
  assert.deepEqual(r.answers.own, { q1: true }, "an option that is not offered is dropped");
  assert.match(r.asked.sus[0], /chatbot/);
  assert.equal(recordAnswers(q, {}), null);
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

test("real users fill in the questionnaire after the chat, and scores reach the results", async (t) => {
  const { call, projectId } = await setup(t);
  const pub = (method, path, body) => call(method, path, body, { auth: false });
  const empty = await call("GET", `/api/projects/${projectId}/questionnaire`);
  assert.deepEqual(empty.data.questionnaire.instruments, []);
  assert.equal(empty.data.isSet, false);
  const saved = await call("PUT", `/api/projects/${projectId}/questionnaire`, { questionnaire: { instruments: ["umux_lite", "sus"], own: [{ text: "How likely are you to use it again?", type: "scale10" }] } });
  assert.deepEqual(saved.data.questionnaire.instruments, ["umux_lite", "sus"]);

  const token = (await call("PUT", `/api/projects/${projectId}/share`, { share: { enabled: true, requireConsent: false } })).data.share.token;
  const config = await pub("GET", `/api/public/${token}`);
  assert.deepEqual(config.data.questionnaire.instruments.map((i) => [i.key, i.points, i.items.length]), [["umux_lite", 7, 2], ["sus", 5, 10]]);
  assert.deepEqual([config.data.questionnaire.own[0].type, config.data.questionnaire.own[0].min, config.data.questionnaire.own[0].max], ["rating", 0, 10], "older 0–10 questions become rating scales");

  const { conversationId, key } = (await pub("POST", `/api/public/${token}/start`, {})).data;
  await pub("POST", `/api/public/${token}/chat/${conversationId}/messages`, { key, text: "Can I cancel?" });
  await pub("POST", `/api/public/${token}/chat/${conversationId}/end`, { key, reason: "finished", rating: 4 });
  assert.equal((await pub("POST", `/api/public/${token}/chat/${conversationId}/questionnaire`, { key: "wrong", answers: {} })).status, 403);
  assert.equal((await pub("POST", `/api/public/${token}/chat/${conversationId}/questionnaire`, { key, answers: {} })).status, 400);
  const sent = await pub("POST", `/api/public/${token}/chat/${conversationId}/questionnaire`, { key, answers: { umux_lite: [7, 6], sus: [5, 1, 5, 1, 5, 1, 5, 1, 5, 2], own: { q1: 9 } } });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));

  const conv = (await call("GET", `/api/conversations/${conversationId}`)).data.conversation;
  assert.equal(conv.meta.questionnaire.by, "participant");
  assert.equal(conv.meta.questionnaire.scores.umux_lite.score, 91.7);
  assert.equal(conv.meta.questionnaire.scores.sus.score, 97.5);

  const m = await call("GET", `/api/projects/${projectId}/results/measures`);
  assert.equal(m.data.questionnairesReturned, 1);
  const q = Object.fromEntries(m.data.questionnaire.map((x) => [x.key, x.values.all]));
  assert.equal(q.q_sus.value, 97.5);
  assert.equal(q.q_umux_lite.value, 91.7);
  assert.equal(q.q_own_q1.value, 9);
  assert.equal(q.q_bus11, undefined, "only instruments in use are listed");

  // Switched off for real users: the chat shows no questionnaire.
  await call("PUT", `/api/projects/${projectId}/questionnaire`, { questionnaire: { realUsers: false } });
  assert.equal((await pub("GET", `/api/public/${token}`)).data.questionnaire, null);
});

test("simulated users can fill in the questionnaire in character", async (t) => {
  const claude = fakeClaude();
  const { call, projectId } = await setup(t, claude);
  const p = (await call("POST", `/api/projects/${projectId}/personas`, { name: "Calm member", description: "A library member." })).data.persona;
  const noQ = await call("POST", `/api/projects/${projectId}/runs`, { kind: "simulated", personaIds: [p.id], count: 1, minTurns: 1, maxTurns: 2, questionnaire: true });
  assert.equal(noQ.status, 400, "the questionnaire has to be set up first");
  await call("PUT", `/api/projects/${projectId}/questionnaire`, { questionnaire: { instruments: ["bus11"], own: [{ text: "Did it feel personal?", type: "yes_no" }] } });
  const run = await call("POST", `/api/projects/${projectId}/runs`, { kind: "simulated", personaIds: [p.id], count: 1, minTurns: 1, maxTurns: 2, questionnaire: true });
  assert.equal(run.status, 200, JSON.stringify(run.data));
  const id = run.data.conversationIds[0];
  for (let i = 0; i < 20; i++) if ((await call("POST", `/api/conversations/${id}/step`)).data.done) break;
  const meta = (await call("GET", `/api/conversations/${id}`)).data.conversation.meta;
  assert.equal(meta.questionnaire.by, "simulated");
  assert.equal(meta.questionnaire.scores.bus11.mean, 4);
  assert.equal(meta.questionnaire.answers.own.q1, true);
  assert.equal(meta.askQuestionnaire, undefined);
  const prompt = claude.calls.at(-1).messages[0].content;
  assert.match(prompt, /Calm member[\s\S]*fill in a short questionnaire[\s\S]*The chatbot was able to keep track of context/);

  // Runs without the box ticked do not ask.
  const plain = await call("POST", `/api/projects/${projectId}/runs`, { kind: "simulated", personaIds: [p.id], count: 1, minTurns: 1, maxTurns: 2 });
  const pid = plain.data.conversationIds[0];
  for (let i = 0; i < 20; i++) if ((await call("POST", `/api/conversations/${pid}/step`)).data.done) break;
  assert.equal((await call("GET", `/api/conversations/${pid}`)).data.conversation.meta.questionnaire, undefined);
});

test("own questions of every type, and items left out of standard questionnaires", async (t) => {
  const q = sanitiseQuestionnaire({
    instruments: ["bus11", "sus"],
    removed: { bus11: [0, 1], sus: [9], umux_lite: [0, 1] },
    own: [
      { text: "How warm was the chatbot?", type: "rating", min: 1, max: 10, low: "Cold", high: "Warm" },
      { text: "What did you use it for?", type: "multi", options: ["Booking", "Cancelling", "Booking", ""] },
      { text: "Which device?", type: "choice", options: ["Phone", "Laptop"] },
      { text: "Bad scale", type: "rating", min: 5, max: 3 },
      { text: "Anything else?", type: "text" },
      { text: "Agree?", type: "likert7" },
    ],
  });
  assert.deepEqual(q.removed, { bus11: [0, 1], sus: [9] }, "every item of UMUX-LITE cannot be left out");
  assert.deepEqual(q.own[1].options, ["Booking", "Cancelling"], "duplicate and empty options are dropped");
  assert.deepEqual([q.own[3].min, q.own[3].max], [1, 3], "a scale starts at 0 or 1 and runs upwards");
  assert.deepEqual([q.own[5].type, q.own[5].min, q.own[5].max, q.own[5].high], ["rating", 1, 7, "Strongly agree"]);
  const bus = [null, null, 4, 4, 4, 3, 3, 3, 3, 1, 5];
  const r = recordAnswers(q, {
    bus11: bus, sus: [5, 1, 5, 1, 5, 1, 5, 1, 5, null],
    own: { q1: 9, q2: ["Cancelling", "Booking", "Nonsense"], q3: "Phone", q4: 2, q5: "  ", q6: 8 },
  });
  assert.equal(r.scores.bus11.adapted, true);
  assert.equal(r.scores.bus11.items, 9);
  assert.equal(r.scores.bus11.mean, 3.33);
  assert.equal(r.scores.bus11.factors.accessibility, undefined, "a factor with all its items left out has no mean");
  assert.equal(r.scores.sus, undefined, "SUS with an item left out has no standard score");
  assert.deepEqual(r.answers.own, { q1: 9, q2: ["Cancelling", "Booking"], q3: "Phone", q4: 2 }, "out-of-range (8 on 1–7) and empty answers are dropped");
  assert.deepEqual(r.removed, { bus11: [0, 1], sus: [9] });
});

test("deleted items are not shown or asked, and simulated answers land on the right items", async (t) => {
  const claude = fakeClaude();
  const { call, projectId } = await setup(t, claude);
  await call("PUT", `/api/projects/${projectId}/questionnaire`, { questionnaire: {
    instruments: ["bus11"], removed: { bus11: [0, 1] },
    own: [{ text: "What did you use it for?", type: "multi", options: ["Booking", "Cancelling"] }, { text: "Warmth", type: "rating", min: 0, max: 10 }],
  } });
  const token = (await call("PUT", `/api/projects/${projectId}/share`, { share: { enabled: true, requireConsent: false } })).data.share.token;
  const form = (await call("GET", `/api/public/${token}`, undefined, { auth: false })).data.questionnaire;
  assert.deepEqual(form.instruments[0].items.map((i) => i.index), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(form.instruments[0].items[0].text, "Communicating with the chatbot was clear.");

  const p = (await call("POST", `/api/projects/${projectId}/personas`, { name: "Calm member", description: "A library member." })).data.persona;
  const run = await call("POST", `/api/projects/${projectId}/runs`, { kind: "simulated", personaIds: [p.id], count: 1, minTurns: 1, maxTurns: 2, questionnaire: true });
  const id = run.data.conversationIds[0];
  for (let i = 0; i < 20; i++) if ((await call("POST", `/api/conversations/${id}/step`)).data.done) break;
  const prompt = claude.calls.at(-1).messages[0].content;
  assert.doesNotMatch(prompt, /easily detectable|easy to find the chatbot/, "deleted items are not asked");
  assert.equal(claude.calls.at(-1).schema.properties.bus11.minItems, 9);
  const meta = (await call("GET", `/api/conversations/${id}`)).data.conversation.meta;
  assert.deepEqual(meta.questionnaire.answers.bus11, [null, null, 4, 4, 4, 4, 4, 4, 4, 4, 4]);
  assert.equal(meta.questionnaire.scores.bus11.adapted, true);
  assert.deepEqual(meta.questionnaire.answers.own, { q1: ["Booking"], q2: 4 });

  const m = await call("GET", `/api/projects/${projectId}/results/measures`);
  const keys = m.data.questionnaire.map((x) => x.name);
  assert.ok(keys.includes("What did you use it for? – Booking"));
  assert.ok(keys.includes("Warmth (0–10)"));
  assert.match(m.data.questionnaire.find((x) => x.key === "q_bus11").definition, /Adapted: items 1, 2 left out/);
});
