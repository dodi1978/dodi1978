# Conversation Design Workbench

A web app for conversation designers and researchers: build a RAG chatbot over your own documents, create user interactions with it, and test standard and self-written evals on them, qualitatively and quantitatively.

**Status: all 6 stages built** – projects, chatbot builder and test chat (stage 1); personas and creating interactions (stage 2); the codebook, coding by hand and by AI, and agreement (stage 3); standard measures, results and the table read (stage 4); questionnaires (stage 5); exports (stage 6). The full feature list and build order are in the shared feature-list document.

- To put it online: see [DEPLOY.md](DEPLOY.md) (Netlify, step by step).
- Hosting: Netlify (static pages + one serverless function) with Postgres. The same code runs as a plain Node server (`npm start`), for example on Render.

## What Stage 1 does

- **Projects**: create, rename, duplicate (documents and bot versions, not conversations) and delete. Everything is saved in the database.
- **Documents**: upload PDF, Word (.docx), text, Markdown or HTML; add a web page; or paste text. Documents are split into passages of about 1,500 characters and indexed with Voyage AI for meaning-based search, in batches with a progress bar. Keyword search (Postgres full text) works as well, and takes over if Voyage AI is not set up or fails.
- **Try the search**: see which passages a question retrieves, with scores, before the bot answers.
- **Chatbot**: system instructions, model (Claude Opus 5.5, Sonnet 5.5 or Haiku 5.5), effort, passages per question, maximum answer length and a no-answer message. The grounding rules the app adds are shown on screen. Settings are saved as numbered **versions**, and every conversation records which version answered.
- **Test chat**: type as the user and the bot answers live. Each reply shows the passages it was given, search mode, response time, cost, and flags for "no answer", declined requests and model fallbacks. Conversations are saved as `hand-written` interactions for analysis in later stages.
- **Costs**: estimated API cost per project, by service.
- **Passphrase**: one shared passphrase protects the workbench (no user accounts).

## What Stage 2 adds

- **Personas**: write your own (who they are, an optional goal, how they write, language background), add a starter set of eight (two of them adversarial), or generate personas from a short brief with AI. Personas are descriptive, as in conversation design practice.
- **Rapport framework**: personas are described with a rapport framework, by default Dippold's Taxonomy of Human-Chatbot Rapport (Goals, Autonomy, Attention, Face, Fairness, Ethicality, with their build/break behaviours). The framework can be edited per project (rename, add or remove dimensions, or reset). For each dimension a persona has an importance (low, medium, high) and a note. Simulated users react to the bot in line with these needs, and at the end rate each dimension 1–5 with a comment, in character. Conversations store the framework they were run with.
- **Personas from user research**: import a spreadsheet (one row per persona; columns matched by name, levels as words or numbers on any scale, optional evidence quotes, with a downloadable template).
- **Simulated conversations**: an AI plays chosen personas in full multi-turn conversations with a chosen bot version, between a minimum and maximum number of user messages, and gives a satisfaction rating (1–5, with a comment) in character at the end. Each run has a **scenario mix**: how many conversations should include the user asking for a human, giving up partway, or misreading a reply (the rest are normal). Scenarios are assigned at random across personas, the moment each happens is chosen at random, and each conversation is recorded with its scenario, so they are known ground truth for checking evals. Runs go one turn per request (each well within Netlify's time limit) with a progress bar, and can be stopped and continued.
- **Test questions**: generate one-off questions from the documents (a set share of them deliberately not answerable from the documents, and marked as such), edit the list, and run each through the bot.
- **Written conversations**: write both sides by hand, for example a deliberately ungrounded reply.
- **Import**: CSV or Excel (one row per message: conversation, speaker, text) or pasted "User: / Bot:" transcripts, with a preview before importing.
- **Interactions**: every conversation in one list, filterable by source, persona, bot version and run, with a detail page showing the goal, outcome, rating, planned behaviour and the persona as it was used.

## Menu

| Tab | What is in it |
|---|---|
| Overview | **Your project, step by step** (what is done, what is next, with links), project details, counts, API cost, recent activity |
| Study setup | **Knowledge base** (documents, indexing, try the search), **Bot settings** (instructions, model, versions), **Participant chat** (the link for participants and its settings, including the questionnaire after the chat, and recent chats with real users), **Questionnaires** (saved questionnaires from BUS-11, SUS and UMUX-LITE items and your own questions) |
| Interactions | **All interactions** (every interaction, simulated or real, labelled by type, with counts, filters, a page per conversation and the table read) and **Create interactions**: **Personas** (one page: your personas, with “Add personas” to write one, add the starter set, generate from a brief or import a spreadsheet; the rapport framework is edited from the persona form), **Simulate conversations**, **Test questions**, **Test chat** (chat with the bot yourself), **Write a conversation**, **Import transcripts**, with the runs |
| Coding | **Codebook** (code sets and their codes; one “Add a code set” for the ready-made library, your library, a file, or an empty set), **Code by hand**, **AI coding** |
| Results | **Measures** (from the records, judged, questionnaires), **Coded results** (counts and percentages per code and category, compared across groups or yours and the AI's side by side), **Agreement** (you vs the AI), **Find & read** (search and filter by code) |
| Exports | Every export in one place (data, setup, results, questionnaires, code sets, NVivo, complete archive) and the export history |

Every tab has an **Export** menu for what it shows. Rarely needed settings are under **More options** (a code's condition and the unit it is coded on; the AI coder's model and effort; a simulation's scenario mix, the model playing the users, and the run name). Results use the same **Whose coding** choice everywhere (only mine by default; only the AI's; side by side or either where it makes sense). Addresses from earlier versions of the menu still work and redirect.

## Exports (Stage 6)

Everything in a project can be exported. Every export is recorded in the **export history**.

- **Exports tab** (top menu), with everything in one place:
  - **Complete archive** (zip): data.xlsx, setup.xlsx, the NVivo package and every code set (.json and .qdc), with a README.
  - **Data**, with filters (type, persona, bot version, run, questionnaire answered): an **Excel workbook** with *About* (what each sheet and column means), *Conversations* (one row each, with conversation-level codes, yours and the AI's, as columns), *Messages* (one row each, with that message's codes as columns), *Codes* (one row per code applied: value with superior categories, stored value, coder, your note or the AI's reason, highlights, version), *Passages* (the passages the bot was given for each reply), one sheet per *questionnaire* (answers and scores), and *Codebook*; or **CSV** of any one sheet; or the **NVivo package** (a text document per conversation with “User:”/“Chatbot:” paragraphs for autocoding by speaker, a classification sheet, the code sets as a REFI-QDA codebook for NVivo, ATLAS.ti and MAXQDA, and GUIDE.txt).
  - **Project setup** (Excel or JSON; personas also CSV): bot versions with their instructions and settings, documents and knowledge base passages, personas and the rapport framework, questionnaires, real-user chat settings and each run's settings.
  - **Results**: Measures (with definitions), Coded results and Agreement (with the disagreements) per code set.
  - **Questionnaires**: the questions, and the answers, per questionnaire.
  - **Code sets**: a Workbench file (.json, importable under Coding → Codebook → Import a code set file), a REFI-QDA codebook (.qdc) or a readable spreadsheet.
  - **Export history**: date, what, the filters or choices used, file name and size, with “Download again” (the same export with the current data) and “Clear history”.
- **Export buttons on each tab** for what that tab shows: Study setup (the chatbot; the participant chat: real-user conversations, NVivo package, chat settings and runs), Personas, Questionnaires (questions, answers), Interactions (with the current filters: workbook, CSV per level, NVivo package), each conversation (transcript .txt, or Excel with its messages, codes, passages and answers), Codebook (each code set), and each Results page as shown (Measures, Coded results, Agreement, Find & read).
- **Not included**, on purpose: the passphrase, the secret address of the chat link, API keys and the search embeddings. Coding cannot be carried into NVivo, ATLAS.ti or MAXQDA (they cannot import it); it is in the Excel workbook. Whole projects cannot be imported back (code sets can).
- Netlify sends at most about 6 MB per response; for very large projects, export the data in parts with the filters.

## Questionnaires (Stage 5)

- **Study setup → Questionnaires**: any number of questionnaires per project, each saved under a **title**, with an introduction and an ordered list of questions. Create one empty or from whole standard questionnaires; edit, duplicate or delete it (answers already given are kept).
- **Item bank**: add **single items** from the standard questionnaires, or all of them, to put together your own selection:
  - **BUS-11** (chatBot Usability Scale; Borsci et al. 2023), 11 items, 1–5. The item wording is prefilled: check it against the published scale before use.
  - **SUS** (Brooke 1996), 10 items, 1–5.
  - **UMUX-LITE** (Lewis, Utesch & Maher 2013), 2 items, 1–7.
  - Items can be reworded (e.g. “system” → “chatbot”), reordered and deleted, and mixed with your own questions.
- **Your own questions**: rating scale (from 0 or 1 to 2–10, with end labels, or a common scale), multiple choice with one answer, multiple choice with several answers, yes/no, and open question.
- **Standard scores** are calculated when the items they need are included: SUS (0–100: odd items − 1, 5 − even items, × 2.5) and UMUX-LITE (0–100: (item 1 + item 2 − 2) / 12 × 100; the older SUS regression is not applied) need every item; BUS-11 (0–100 from the mean, plus factor means 1–5) is scored on the items included, marked “adapted” when not all 11 are. The editor shows which scores your selection allows. Every item also gets its own mean under Results.
- **Linking**: Study setup → Participant chat chooses the questionnaire shown after the chat (after the satisfaction rating); Interactions → Create interactions → Simulate conversations chooses the one simulated users fill in, in character; Interactions can be filtered by the questionnaire answered, and each conversation's page shows the answers with a link to the questionnaire; Results → Measures shows one questionnaire at a time (choose which), compared across groups.
- Answers are stored with the questions as they were asked, so later edits do not change earlier records. A project's questionnaire from the first version of this stage is moved into the tab automatically, with its answers.

## Results (Stage 4)

- **Measures**: standard measures from the Conversation Design Evals list, calculated from the conversations' records with no coding: engagement, escalation, abandonment and containment rates; goal reached (the simulated users' own view); fallback / no-match rate; efficiency (user turns, real users' duration, bot response time); reply and message length; CSAT (mean and % satisfied). Below them, in the same table, the **judged (coded)** measures from the Bot reply quality and Conversation outcomes sets: resolution rate (and resolved at least partly), overall conversational quality, adversarial attempts (and how many succeeded), fully grounded and ungrounded replies, answer and retrieval relevance, completeness, instruction following, text quality, multi-turn quality and safe replies. These use either your coding or the AI's coding (you choose), and are found by the codes' keys, so copies of the sets count too. Each value shows what it is based on (count out of n, or mean with median and n), because not every kind of interaction records everything, and the page explains how each measure is operationalised, with its source. Compare by type of interaction, real users vs workbench, persona, bot version or run; filter by type.
- **Coded results**: for any code set (and unit), how many coded units have each category, and the percentage of the units coded with that code, with superior categories totalling their subordinate ones and means for scales. By default your coding and the AI's are shown side by side; or compare groups (type, real vs workbench, persona, bot version, run) using either your coding or the AI's coding (you choose). “Only show categories that were used” hides empty categories. Clicking a category opens those units in Find & read.
- **Agreement**: you vs the AI per code (moved here from Coding), as described under Coding below.
- **Find & read**: search all messages by their words, and/or find units coded with a category (a superior category also finds its subordinate ones), by you, the AI or either. Each result shows its conversation, the message it answers, and the codes applied to it with the AI's reasons and your notes; with a code filter, the matching code comes first and the others fold away.
- **Table read**: every conversation page has a “Table read” button (also in each row of the Interactions list and on each result in Find & read): the conversation as a script (USER / BOT, or the persona's name), with line numbers, stage directions (planned misreadings, asking for a human, the no-answer message), plain or formatted bot text, and an estimate of the reading time. “Print” prints only the script.

## Coding (Stage 3)

- **Code sets** apply to one kind of unit: user messages, bot replies, bot replies with the user message they answer (pairs), or whole conversations. Each code has a definition and a result type (yes/no, one category, several categories, scale, number, comment), optional categories with definitions, optional instructions for the AI, and an optional condition (it applies only when another code has certain values). Changing what a code means makes a new version; agreement compares only coding done with the same version.
- **Library** (copied into a project, then editable): CCSARP requests (Blum-Kulka, House & Kasper 1989: request type – no request, request for information, request for action; head act strategy, the nine strategies under the three levels of directness; perspective; alerters; internal modification, with syntactic downgraders, lexical/phrasal downgraders and upgraders as superior categories; supportive moves, mitigating and aggravating; some categories adapted for written chat); Brown & Levinson (1987) politeness, one code per superstrategy (positive politeness, negative politeness and off record with their 15, 10 and 15 strategies; bald on record; no FTA); bot reply quality, coded per bot reply (groundedness, answer relevance, retrieval relevance, completeness, instruction following, text quality, multi-turn quality, safety); conversation outcomes, coded per whole conversation (resolution, overall quality, adversarial attempt and outcome); and rapport, built from the project's framework (per dimension, one “effect on rapport” code: builds rapport and breaks rapport, each with the framework's behaviours under it, or neutral). Changes to the library only affect sets added afterwards.
- **Codes on more than one unit**: a code can be “Coded on” another unit than its set (e.g. whole conversations in a set of reply codes). Code by hand, AI coding, Coded results and Agreement then show a switch for each unit, and each unit is coded, compared and counted on its own. A code can only depend on a code on the same unit.
- **Highlighting evidence**: while coding by hand, select words in the message and click “+ Highlight” under a code to keep them as evidence for that code. Highlights are kept with your coding, marked in the text in Find & read, listed on the conversation page, and shown to the AI in your examples.
- **Draft instructions with AI**: in the code editor, “Draft with AI” writes instructions for the AI coder (decision rules, borderline cases) from the code's definition and categories, or improves the instructions already there. Nothing is saved until you save the code.
- **Your own library**: “Save to library” on any code set saves a copy of its codes (with their hierarchies and your notes, not the coding) to a library shared by all your projects, listed under “Your code sets”. Saving the same set again updates its library copy; projects that already added it keep their own copy. The library copy stays if the project it came from is deleted, and can be removed from the library.
- **Superior and subordinate categories**: any category can sit under a superior category (up to three levels). Coders choose the most specific category, or the superior one if none of its subordinate categories fits; conditions on a superior category are met by its subordinate ones; and agreement is also reported at the level of superior categories (e.g. directness level as well as head act strategy).
- **Building hierarchies yourself**: in the code editor each category is a row in an outline. → puts a category under the one above it, ← moves it back up a level, ↑ ↓ reorder, and “+ sub” adds a subordinate category. Each project keeps its own hierarchies; library sets are only a starting point.
- **Notes**: each code has “Your notes on this code” (a memo for you; not shown to the AI and not a new version of the code). While coding by hand, “+ Note” adds a note to the code you just chose for that message; your notes appear next to the AI's reasons under Agreement.
- **Coded results** (under Results): see below. Each conversation's page also lists the codes applied to each message, and to the whole conversation, with the hierarchy path, who applied them (you, AI, or “you & AI” when you agree) and any notes or AI reasons.
- **Choosing which codes to use**: in Code by hand and AI coding you can work on some of a set's codes only (the choice carries over between the two); codes that a chosen code depends on are included automatically, and your (or the AI's) other codes on the same units are kept.
- **Code by hand**: each unit is shown in its conversation; conditional codes appear only when they apply. Any coded unit can be marked as an example for the AI. The AI's codes can be shown alongside (hidden by default).
- **AI coding**: one request per unit (within the time limit), three at a time, with a cost estimate first, progress and stop. The AI sees the code definitions, up to 8 of your most recent examples, the unit and the conversation before it, and for bot replies the passages and system instructions the bot had. It does not see the interaction type, title, persona, scenario or ratings. It gives a short reason per code.
- **Agreement**: per code, the number of units coded by both, percentage agreement and Cohen's kappa (quadratic weighted kappa for scales; category by category for multi-choice codes), with Landis & Koch labels. Disagreements are listed with the AI's reason, and you can look again, accept the AI's code, or keep yours and make it an example.

## Real users (public chat link)

Under Study setup → Participant chat, every project has a link (switched off until you switch it on) (`/c/<code>`) that participants open without the passphrase. They see an information text and, optionally, a consent statement to agree to; then they chat with the chosen bot version, and can end the chat or press "Talk to a person" (recorded as an escalation). At the end they can give a 1–5 satisfaction rating with a comment. Conversations are saved as source `real`, with consent time, how the chat ended and the rating; chats closed without ending are shown as "not ended". Participants never see passages or settings. Limits per link: chats per 24 hours and messages per chat. The link can be switched off or replaced (the old one then stops working).

## Configuration (environment variables)

| Variable | Required | Purpose |
|---|---|---|
| `WORKBENCH_PASSPHRASE` | yes | The passphrase for opening the workbench |
| `ANTHROPIC_API_KEY` | yes | Claude, for the chatbot |
| `VOYAGE_API_KEY` | recommended | Meaning-based search (keyword search without it) |
| `DATABASE_URL` / `NETLIFY_DB_URL` / `NETLIFY_DATABASE_URL` | yes, online | Postgres connection string (the first one set is used) |
| `VOYAGE_MODEL` | no | Embedding model, default `voyage-4` |
| `INSECURE_COOKIES` | no | Set to `1` only for local testing over plain http |

## Running it on your own computer

```bash
npm install
```

```bash
WORKBENCH_PASSPHRASE=test INSECURE_COOKIES=1 ANTHROPIC_API_KEY=sk-ant-... npm start
```

Then open http://localhost:3000. Without `DATABASE_URL`, data is stored in a local `.data` folder.

## Tests

```bash
npm test
```

The tests use an in-memory Postgres (PGlite) and stand-ins for Claude and Voyage AI, so they cost nothing. To also run them against a real Postgres (with pgvector, if installed), set `TEST_DATABASE_URL` and run the files one at a time, since they share that database:

```bash
TEST_DATABASE_URL=postgres://… node --test --test-concurrency=1 test/*.test.js
```

## Code layout

| Path | What it is |
|---|---|
| `src/app.js` | The whole API as one function (web-standard Request → Response) |
| `src/rag.js` | Retrieval and building what Claude is sent |
| `src/documents.js` | Text extraction and splitting into passages |
| `src/personas.js`, `src/simulate.js` | Personas, the simulated user, question and persona generation |
| `src/framework.js` | The rapport framework (GAAFFE default) and persona rapport profiles |
| `src/codebooks.js`, `src/coding.js`, `src/agreement.js` | The code library, coding (units, by hand, by AI) and agreement statistics |
| `src/results.js` | Standard measures from the records, grouping for comparisons (find and coded results by group are in `src/coding.js`) |
| `src/exports.js` | Excel and CSV exports (data, setup, single conversations, questionnaires), the NVivo package, the complete archive, code set files and import, and the export history (Results exports are in `src/results.js` and `src/coding.js`) |
| `src/questionnaires.js` | Saved questionnaires: the item bank (BUS-11, SUS, UMUX-LITE), own questions, scoring from the items included, and simulated users answering in character |
| `src/importer.js` | Reading CSV, Excel and pasted transcripts, and persona spreadsheets |
| `src/ai.js`, `src/embeddings.js` | Claude and Voyage AI clients |
| `src/db.js` | Database connection and tables |
| `netlify/functions/api.mjs` | Netlify wrapper around `src/app.js` |
| `server.js` | Plain Node wrapper (local, Render) |
| `public/` | The pages (plain HTML, CSS and JavaScript; no build step): `app.js` (stage 1 pages), `interactions.js` (personas and interactions), `coding.js` (coding), `results.js` (results), `questionnaire.js` (the Questionnaires tab), `exports.js` (the Exports tab), `chat.js` (the participant chat), `ui.js` (shared parts), `markdown.js` |
