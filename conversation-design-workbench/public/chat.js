// The public chat page: what real users (participants) see through a shared link.
// It shows only the conversation, never the bot's settings or documents.

import { renderMarkdown } from "./markdown.js";

const app = document.getElementById("app");
const token = location.pathname.split("/").filter(Boolean)[1] ?? "";
const base = `/api/public/${encodeURIComponent(token)}`;
let config = null;
let session = null; // { conversationId, key }

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

async function call(method, path, body) {
  const res = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function show(...nodes) {
  app.replaceChildren(...nodes.flat().filter(Boolean));
}

function notice(text) {
  return h("p", { class: "notice danger" }, text);
}

async function start() {
  try {
    config = await call("GET", "");
  } catch (err) {
    show(h("div", { class: "p-card" }, h("h1", {}, "Chat unavailable"), h("p", {}, err.message)));
    return;
  }
  document.title = config.title;
  welcome();
}

function welcome() {
  const agree = h("input", { type: "checkbox", id: "agree" });
  const error = h("div");
  const begin = h("button", { class: "primary", onclick: async () => {
    if (config.requireConsent && !agree.checked) {
      error.replaceChildren(notice("Please tick the box to agree before starting."));
      return;
    }
    begin.disabled = true;
    try {
      session = await call("POST", "/start", { consent: config.requireConsent ? agree.checked : undefined });
      chat();
    } catch (err) {
      error.replaceChildren(notice(err.message));
      begin.disabled = false;
    }
  } }, "Start chat");
  show(h("div", { class: "p-card" },
    h("h1", {}, config.title),
    config.welcome ? h("p", { class: "p-welcome" }, config.welcome) : null,
    config.requireConsent ? h("label", { class: "p-consent", for: "agree" }, agree, h("span", {}, config.consentText || "I agree.")) : null,
    error,
    begin));
}

function bubble(role, text) {
  return h("div", { class: `msg ${role}` }, h("div", { class: role === "assistant" ? "bubble formatted" : "bubble" }, role === "assistant" ? renderMarkdown(text) : text));
}

function chat() {
  const log = h("div", { class: "p-log", "aria-live": "polite" });
  const input = h("textarea", { "aria-label": "Your message", placeholder: "Type your message…", rows: 1, maxlength: 2000 });
  const send = h("button", { class: "primary", type: "submit" }, "Send");
  const note = h("div", { class: "p-note", hidden: true });
  const typing = h("div", { class: "typing", hidden: true }, "Typing…");
  let busy = false;
  const submit = async () => {
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    send.disabled = true;
    log.append(bubble("user", text));
    input.value = "";
    typing.hidden = false;
    log.scrollTop = log.scrollHeight;
    try {
      const { reply, remaining } = await call("POST", `/chat/${session.conversationId}/messages`, { key: session.key, text });
      log.append(bubble("assistant", reply));
      if (remaining <= 3) {
        note.hidden = false;
        note.textContent = remaining > 0 ? `You can send ${remaining} more message${remaining === 1 ? "" : "s"} in this chat.` : "This chat has reached its maximum length. Please end the chat.";
      }
    } catch (err) {
      log.append(notice(err.message));
    } finally {
      typing.hidden = true;
      busy = false;
      send.disabled = false;
      input.focus();
      log.scrollTop = log.scrollHeight;
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  });
  const end = (reason) => async () => {
    try {
      await call("POST", `/chat/${session.conversationId}/end`, { key: session.key, reason });
    } catch {
      // Ending is best effort; the conversation is saved either way.
    }
    finished(reason);
  };
  show(h("div", { class: "p-card p-chat" },
    h("div", { class: "p-head" }, h("h1", {}, config.title)),
    log,
    typing,
    note,
    h("form", { class: "p-input", onsubmit: (e) => { e.preventDefault(); submit(); } }, input, send),
    h("div", { class: "p-actions" },
      h("button", { type: "button", onclick: end("finished") }, "End chat"),
      config.offerHuman ? h("button", { type: "button", onclick: end("human") }, "Talk to a person") : null)));
  input.focus();
}

function finished(reason) {
  const parts = [];
  if (reason === "human" && config.humanMessage !== undefined) parts.push(h("p", {}, config.humanMessage));
  if (!config.askRating) {
    if (config.questionnaire) return questionnaire(parts);
    show(h("div", { class: "p-card" }, h("h1", {}, "Thank you"), parts, h("p", {}, "The chat has ended. You can close this page.")));
    return;
  }
  let score = 0;
  const buttons = [1, 2, 3, 4, 5].map((n) => h("button", { type: "button", "aria-pressed": "false", "aria-label": `${n} out of 5`, onclick: () => {
    score = n;
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i + 1 === n)));
  } }, String(n)));
  const comment = h("textarea", { id: "comment", rows: 3, maxlength: 1000, placeholder: "Optional" });
  const error = h("div");
  const done = () => (config.questionnaire ? questionnaire([]) : show(h("div", { class: "p-card" }, h("h1", {}, "Thank you"), h("p", {}, "Your feedback has been saved. You can close this page."))));
  show(h("div", { class: "p-card" },
    h("h1", {}, "Thank you"),
    parts,
    h("p", {}, h("strong", {}, "How satisfied were you with this conversation?")),
    h("p", { class: "small muted" }, "1 = very dissatisfied, 5 = very satisfied"),
    h("div", { class: "stars", role: "group", "aria-label": "Satisfaction" }, buttons),
    h("label", { for: "comment" }, "Anything you would like to add?"),
    comment,
    error,
    h("div", { class: "row", style: "margin-top:1rem" },
      h("button", { class: "primary", onclick: async () => {
        if (!score) {
          error.replaceChildren(notice("Please choose a number from 1 to 5, or skip."));
          return;
        }
        try {
          await call("POST", `/chat/${session.conversationId}/end`, { key: session.key, reason, rating: score, comment: comment.value });
        } catch {
          // Best effort.
        }
        done();
      } }, "Send feedback"),
      h("button", { class: "link-button", onclick: async () => {
        try {
          await call("POST", `/chat/${session.conversationId}/end`, { key: session.key, reason, skipRating: true });
        } catch {
          // Best effort.
        }
        done();
      } }, "Skip"))));
}

// The questionnaire after the chat: standard items on agreement scales, then the
// researcher's own questions. Every question can be left out; "Skip" sends nothing.
let qCount = 0;
function scaleQuestion(text, points, anchors, from = 1) {
  const id = `q${qCount++}`;
  let value = null;
  const options = Array.from({ length: points }, (_, i) => from + i).map((n) => {
    const input = h("input", { type: "radio", name: id, id: `${id}-${n}`, value: String(n), onchange: () => { value = n; } });
    return h("label", { class: "q-option", for: `${id}-${n}` }, input, h("span", {}, String(n)));
  });
  const node = h("fieldset", { class: "q-item" },
    h("legend", {}, text),
    h("div", { class: "q-scale" }, options),
    h("div", { class: "q-anchors", "aria-hidden": "true" }, h("span", {}, anchors[0]), h("span", {}, anchors[1])));
  return { node, get: () => value };
}

function questionnaire(parts) {
  const form = config.questionnaire;
  const blocks = [];
  const getters = {};
  for (const inst of form.instruments) {
    const qs = inst.items.map((it) => ({ index: it.index, ...scaleQuestion(it.text, inst.points, inst.anchors) }));
    // Answers by position in the published questionnaire (items left out stay empty).
    getters[inst.key] = () => {
      const full = [];
      for (const q of qs) full[q.index] = q.get();
      return Array.from({ length: Math.max(0, ...qs.map((q) => q.index + 1)) }, (_, i) => full[i] ?? null);
    };
    blocks.push(h("div", { class: "q-block" },
      h("p", { class: "small muted" }, `For each statement, choose from 1 (${inst.anchors[0].toLowerCase()}) to ${inst.points} (${inst.anchors[1].toLowerCase()}).`),
      qs.map((q) => q.node)));
  }
  const own = {};
  const ownNodes = form.own.map((q) => {
    if (q.type === "rating") {
      const sq = scaleQuestion(q.text, q.max - q.min + 1, [q.low || "", q.high || ""], q.min);
      own[q.id] = sq.get;
      return sq.node;
    }
    if (q.type === "multi") {
      const name = `own-${q.id}`;
      const boxes = q.options.map((o, i) => h("input", { type: "checkbox", name, id: `${name}-${i}`, value: o }));
      own[q.id] = () => {
        const picked = boxes.filter((b) => b.checked).map((b) => b.value);
        return picked.length ? picked : null;
      };
      return h("fieldset", { class: "q-item" }, h("legend", {}, q.text),
        h("p", { class: "small muted", style: "margin:0 0 0.4rem; clear:both" }, "Tick all that apply."),
        h("div", { class: "q-choices" }, boxes.map((b, i) => h("label", { class: "q-choice", for: b.id }, b, ` ${q.options[i]}`))));
    }
    if (q.type === "text") {
      const area = h("textarea", { id: `own-${q.id}`, rows: 3, maxlength: 2000 });
      own[q.id] = () => area.value.trim() || null;
      return h("div", { class: "q-item" }, h("label", { for: `own-${q.id}` }, q.text), area);
    }
    const choices = q.type === "yes_no" ? [["yes", "Yes"], ["no", "No"]] : q.options.map((o) => [o, o]);
    const name = `own-${q.id}`;
    let value = null;
    own[q.id] = () => (q.type === "yes_no" ? (value === null ? null : value === "yes") : value);
    return h("fieldset", { class: "q-item" }, h("legend", {}, q.text),
      h("div", { class: "q-choices" }, choices.map(([v, l], i) => h("label", { class: "q-choice", for: `${name}-${i}` },
        h("input", { type: "radio", name, id: `${name}-${i}`, value: v, onchange: () => { value = v; } }), ` ${l}`))));
  });
  if (ownNodes.length) blocks.push(h("div", { class: "q-block" }, ownNodes));
  const error = h("div");
  const thanks = () => show(h("div", { class: "p-card" }, h("h1", {}, "Thank you"), h("p", {}, "Your answers have been saved. You can close this page.")));
  const send = h("button", { class: "primary", onclick: async () => {
    const answers = Object.fromEntries(Object.entries(getters).map(([k, g]) => [k, g()]));
    answers.own = Object.fromEntries(Object.entries(own).map(([k, g]) => [k, g()]).filter(([, v]) => v !== null));
    const any = Object.values(answers).some((v) => (Array.isArray(v) ? v.some((x) => x !== null) : v && Object.keys(v).length));
    if (!any) {
      error.replaceChildren(notice("Please answer at least one question, or skip."));
      return;
    }
    send.disabled = true;
    try {
      await call("POST", `/chat/${session.conversationId}/questionnaire`, { key: session.key, answers });
      thanks();
    } catch (err) {
      send.disabled = false;
      error.replaceChildren(notice(err.message));
    }
  } }, "Send answers");
  show(h("div", { class: "p-card q-card" },
    h("h1", {}, "A few questions"),
    parts,
    form.intro ? h("p", {}, form.intro) : null,
    blocks,
    error,
    h("div", { class: "row", style: "margin-top:1rem" }, send,
      h("button", { class: "link-button", onclick: () => show(h("div", { class: "p-card" }, h("h1", {}, "Thank you"), h("p", {}, "The chat has ended. You can close this page."))) }, "Skip"))));
  window.scrollTo(0, 0);
}

start();
