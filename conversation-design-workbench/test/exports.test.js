import { test } from "node:test";
import assert from "node:assert/strict";
import readXlsxFile from "read-excel-file/node";
import { unzipSync, strFromU8 } from "fflate";
import { makeApp, fakeClaude } from "./helpers.js";
import { instrumentQuestions } from "../src/questionnaires.js";

// A project with a written conversation, a real-user chat with a questionnaire, and coding
// by hand and by AI.
async function setup(t) {
  const ctx = await makeApp({ claude: fakeClaude(() => "**Yes**, you can cancel up to 24 hours before.") });
  t.after(() => ctx.db.close());
  await ctx.login();
  const { call } = ctx;
  const projectId = (await call("POST", "/api/projects", { name: "Clinic bot: pilot" })).data.project.id;
  await call("POST", `/api/projects/${projectId}/documents`, { title: "Guide", text: "You can cancel up to 24 hours before." });
  await call("POST", `/api/projects/${projectId}/conversations/written`, {
    title: "Polite request",
    messages: [{ role: "user", text: "Could you possibly tell me how to cancel?" }, { role: "assistant", text: "You can cancel online.\n\n- up to 24 hours before" }],
  });
  const qn = (await call("POST", `/api/projects/${projectId}/questionnaires`, { title: "Pilot questions", questions: [...instrumentQuestions("umux_lite"), { type: "multi", text: "What for?", options: ["Booking", "Cancelling"] }] })).data.questionnaire;
  const token = (await call("PUT", `/api/projects/${projectId}/share`, { share: { enabled: true, requireConsent: false, questionnaireId: qn.id } })).data.share.token;
  const pub = (m, p, b) => call(m, p, b, { auth: false });
  const { conversationId, key } = (await pub("POST", `/api/public/${token}/start`, {})).data;
  await pub("POST", `/api/public/${token}/chat/${conversationId}/messages`, { key, text: "I want to cancel Tuesday" });
  await pub("POST", `/api/public/${token}/chat/${conversationId}/end`, { key, reason: "finished", rating: 5, comment: "Great" });
  await pub("POST", `/api/public/${token}/chat/${conversationId}/questionnaire`, { key, answers: { umux_lite_1: 7, umux_lite_2: 6, q1: ["Cancelling"] } });

  const set = (await call("POST", `/api/projects/${projectId}/code-library`, { preset: "ccsarp_requests" })).data.set;
  const units = (await call("GET", `/api/code-sets/${set.id}/units`)).data.units;
  const polite = units.find((u) => /possibly/.test(u.text));
  await call("PUT", `/api/code-sets/${set.id}/units/${polite.unitId}`, { values: { request_type: "request_for_information", head_act: "7_query_preparatory" }, notes: { head_act: "Ability question" }, highlights: { head_act: [{ messageId: polite.unitId, text: "Could you possibly" }] } });
  await call("POST", `/api/code-sets/${set.id}/units/${polite.unitId}/ai`);
  return { ...ctx, projectId, set, qn, polite, realId: conversationId };
}

const sheetOf = (sheets, name) => sheets.find((s) => s.sheet === name)?.data ?? null;
const rowsAsObjects = (data) => data.slice(1).map((r) => Object.fromEntries(data[0].map((h, i) => [h, r[i]])));

test("the Excel workbook has every level, with codes and questionnaire answers", async (t) => {
  const { raw, projectId, realId, polite } = await setup(t);
  const res = await raw(`/api/projects/${projectId}/export`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /spreadsheetml/);
  assert.match(res.headers.get("content-disposition"), /clinic-bot-pilot-\d{4}-\d{2}-\d{2}\.xlsx/);
  const sheets = await readXlsxFile(Buffer.from(await res.arrayBuffer()));
  assert.deepEqual(sheets.map((s) => s.sheet), ["About", "Conversations", "Messages", "Codes", "Q – Pilot questions", "Codebook"]);

  const convs = rowsAsObjects(sheetOf(sheets, "Conversations"));
  const real = convs.find((r) => r.conversation_id === realId);
  assert.equal(real.type, "Real users");
  assert.equal(real["satisfaction (1-5)"], 5, "numbers stay numbers");
  assert.equal(real["UMUX-LITE score"], 91.7);
  assert.equal(real["questionnaire answered"], "Pilot questions");

  const msgs = rowsAsObjects(sheetOf(sheets, "Messages"));
  const politeRow = msgs.find((r) => r.message_id === polite.unitId);
  assert.equal(politeRow.speaker, "user");
  assert.equal(politeRow["CCSARP: requests – Head act strategy (you)"], "Conventionally indirect › 7 Query preparatory", "codes as columns, with the hierarchy");
  assert.ok(politeRow["CCSARP: requests – Head act strategy (AI)"], "the AI's coding has its own column");

  const codes = rowsAsObjects(sheetOf(sheets, "Codes"));
  const mine = codes.find((r) => r.code === "Head act strategy" && r.coder === "you");
  assert.equal(mine["your note / AI's reason"], "Ability question");
  assert.equal(mine["highlighted passages"], "Could you possibly");
  assert.equal(mine["value (as stored)"], "7_query_preparatory");
  assert.ok(codes.some((r) => r.coder === "AI" && /Because of/.test(r["your note / AI's reason"])));

  const q = rowsAsObjects(sheetOf(sheets, "Q – Pilot questions"));
  assert.equal(q.length, 1);
  assert.equal(q[0]["umux_lite_1: This system's capabilities meet my requirements."], 7);
  assert.equal(q[0]["q1: What for?"], "Cancelling");
  assert.equal(q[0]["UMUX-LITE score"], 91.7);

  const book = rowsAsObjects(sheetOf(sheets, "Codebook"));
  assert.ok(book.some((r) => r.category === "7 Query preparatory" && r["superior category"] === "Conventionally indirect"));
  assert.match(sheetOf(sheets, "About").map((r) => r.join(" ")).join("\n"), /One row per message/);
});

test("CSV of one level, with filters", async (t) => {
  const { raw, projectId, realId } = await setup(t);
  const csv = async (q) => {
    const res = await raw(`/api/projects/${projectId}/export?format=csv&${q}`);
    assert.equal(res.status, 200, await res.clone().text());
    return (await res.text()).replace(/^﻿/, "");
  };
  const convs = await csv("level=conversations");
  assert.equal(convs.trim().split("\r\n").length, 3, "header and two conversations");
  const realOnly = await csv("level=conversations&kind=real");
  assert.equal(realOnly.trim().split("\r\n").length, 2);
  assert.ok(realOnly.includes(realId));
  const msgs = await csv("level=messages");
  assert.match(msgs, /"You can cancel online\.\n\n- up to 24 hours before"/, "line breaks are kept inside quoted cells");
  assert.match(await csv("level=codes"), /Head act strategy/);
  assert.match(await csv("level=questionnaire"), /umux_lite_1: This system/);
  assert.match(await csv("level=codebook"), /Request type/);
  assert.equal((await raw(`/api/projects/${projectId}/export?format=csv&level=nonsense`)).status, 400);
});

test("the NVivo package has documents, a classification sheet, the codebook and a guide", async (t) => {
  const { raw, projectId } = await setup(t);
  const res = await raw(`/api/projects/${projectId}/export/nvivo`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/zip");
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const names = Object.keys(files).sort();
  const root = "clinic-bot-pilot-nvivo/";
  assert.ok(names.includes(`${root}GUIDE.txt`));
  assert.ok(names.includes(`${root}classification.xlsx`));
  assert.ok(names.includes(`${root}codebook.qdc`));
  const docs = names.filter((n) => n.startsWith(`${root}documents/`));
  assert.equal(docs.length, 2);
  const polite = strFromU8(files[docs.find((d) => /Polite request/.test(d))]);
  assert.match(polite, /User: Could you possibly tell me how to cancel\?\r\n\r\nChatbot: You can cancel online\. • up to 24 hours before/, "one paragraph per turn, starting with the speaker");
  const classification = strFromU8(files[`${root}classification.csv`]).replace(/^﻿/, "").split("\r\n");
  assert.match(classification[0], /^Name,type,/);
  const docNames = docs.map((d) => d.slice(`${root}documents/`.length, -4));
  assert.ok(docNames.every((n) => classification.some((l) => l.startsWith(n.includes(",") ? `"${n}"` : n))), "each document has a row named like the file");
  const qdc = strFromU8(files[`${root}codebook.qdc`]);
  assert.match(qdc, /<CodeBook xmlns="urn:QDA-XML:codebook:1.0"/);
  assert.match(qdc, /name="Conventionally indirect" isCodable="true">[\s\S]*name="7 Query preparatory"/, "subordinate categories are nested codes");
  assert.match(strFromU8(files[`${root}GUIDE.txt`]), /Import > Classification Sheets/);
});

test("a code set is exported as a file and imported into another project", async (t) => {
  const { raw, call, set } = await setup(t);
  const res = await raw(`/api/code-sets/${set.id}/export`);
  assert.match(res.headers.get("content-disposition"), /ccsarp-requests-codebook\.json/);
  const file = JSON.parse(await res.text());
  assert.equal(file.format, "conversation-design-workbench/code-set");
  assert.equal(file.codes.length, 6);
  assert.equal(file.codes[0].id, undefined, "no internal ids");
  const other = (await call("POST", "/api/projects", { name: "Second study" })).data.project.id;
  const imported = await call("POST", `/api/projects/${other}/code-sets/import`, { file });
  assert.equal(imported.status, 200, JSON.stringify(imported.data));
  assert.equal(imported.data.codes, 6);
  const copy = (await call("GET", `/api/code-sets/${imported.data.setId}`)).data.set;
  assert.equal(copy.name, "CCSARP: requests");
  assert.equal(copy.codes.find((c) => c.key === "head_act").condition.codeKey, "request_type");
  assert.equal(copy.codes.find((c) => c.key === "head_act").options.find((o) => o.value === "7_query_preparatory").parent, "conventionally_indirect");
  assert.equal((await call("POST", `/api/projects/${other}/code-sets/import`, { file: { name: "x" } })).status, 400);

  assert.match(await (await raw(`/api/code-sets/${set.id}/export?format=qdc`)).text(), /isCodable/);
  const xlsx = await readXlsxFile(Buffer.from(await (await raw(`/api/code-sets/${set.id}/export?format=xlsx`)).arrayBuffer()));
  assert.equal(xlsx[0].sheet, "Codebook");
});

test("downloads need the passphrase", async (t) => {
  const ctx = await makeApp();
  t.after(() => ctx.db.close());
  const res = await ctx.raw("/api/projects/x/export");
  assert.equal(res.status, 401);
});
