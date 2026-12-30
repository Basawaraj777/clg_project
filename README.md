# Topic Studio

Find a topic, practise speaking about it, and track your progress. Built with plain HTML, CSS, and JavaScript. No framework, packages, or build step.

## Run locally

You need Node.js 22 or newer.

```sh
cp .env.example .env   # then fill in your Neon connection string and an AI key
node server.js
```

Open http://localhost:3000. Restart the server after changing `.env`. Without a `DATABASE_URL`, everything still works and is stored in the browser only. Set `PORT` in `.env` to use another port.

A static server such as VS Code Live Server can show the app, but cannot use AI or sync with Neon.

## AI keys

Put `DEEPSEEK_API_KEY`, `GEMINI_API_KEY`, or both in `.env` and restart the server. One is enough. The app connects by itself when it opens. With both keys, click the AI name in the sidebar to switch provider or model; the choice is remembered.

- DeepSeek: https://platform.deepseek.com/api_keys. Default model `deepseek-flash`. Uses account credits: https://api-docs.deepseek.com/quick_start/pricing/.
- Gemini: https://aistudio.google.com/apikey. Default model `gemini-3.5-flash-lite`, listed with free-tier text input/output when this project was created. Access and quotas can change: https://ai.google.dev/gemini-api/docs/pricing.

`server.js` adds the key and forwards the request. The browser is only told whether a key exists, never what it is. **Use offline library** turns AI off without touching `.env`. Never commit a real key.

Each click sends one request. Topic requests have a 35-second timeout and a five-second minimum interval, with no automatic switch between providers. If the AI sends an unreadable topic or report, the app asks once more; nothing else is retried. Errors are shown in plain language, and a failed request leaves the previous topic intact.

## Practise and get a report

1. Open **Practice** and talk about the current topic. Chrome and Edge show your words live (Chrome sends the audio to Google). Brave blocks that service and Firefox has none, so there the app records up to 7 minutes and your connected AI (Gemini or DeepSeek) transcribes it after you press **Stop**. DeepSeek bills transcription by audio length and takes 2 minutes per request, so longer speeches are sent in parts: https://api-docs.deepseek.com/guides/asr/. The app never stores audio. You can also type or paste a speech.
2. Correct any misheard words, so they are not reported as your mistakes.
3. Click **Check my speech**. One request goes to the connected AI, which returns grammar corrections, a verdict on each factual claim, a summary, and one tip. The report opens on its own page, where you can practise the topic again or delete the speech.

The fact check uses the AI model's own knowledge, not a web search, so confirm important facts. Corrections that quote words not in the transcript are dropped. If transcription or a check fails, your recording or transcript is kept so you can try again.

## Dashboard

Shows the next topic to practise (or an unfinished speech), your streak and last seven days, time spoken, pace, and facts right. The grammar chart compares your latest five speeches with the five before. **Work on these** groups mistakes from your last ten speeches, most repeated first. The history table opens any report.

## Neon database

`server.js` reads `DATABASE_URL` from `.env` and talks to Neon, so the password never reaches the browser. `.env` is in `.gitignore`, and the server only serves the app's own files. It creates `topic_studio_topics`, `topic_studio_sessions` and `topic_studio_removed` on first use.

The app syncs when it opens and after every save, check, and deletion. Click the sync status in the sidebar to sync again or see what went wrong. Deletions reach your other browsers on their next sync. If a saved topic differs between browsers, the newest save wins.

There are no user accounts, so the server only accepts connections from this computer. Hosting it publicly needs logins first.

## Features

- Seven category choices, including random across all categories.
- AI-generated topic plus plain-language explanation, three substantive talking points, everyday example, opening, and closing.
- Purpose and depth work in both modes; custom interests use the connected provider.
- Chat icon that opens a discussion of the current topic with the connected provider.
- Explicit offline mode with 18 curated topics, avoiding repeats until a category's library is exhausted. Purpose and depth adapt the offline starting prompts immediately; library titles stay curated.
- Saved topics (up to 100), reopening and removal.
- Copy topic, keyboard-accessible dialogs, visible focus, responsive layout, and reduced-motion support.
- No external fonts, icon libraries, trackers, or asset dependencies.

Saved topics and speech reports are stored in localStorage on this browser/origin. Clearing browser data removes them unless Neon sync is set up. AI keys stay in `.env`. Offline topics are labeled separately from Gemini results.

## Files

- `index.html`: semantic UI and dialogs.
- `styles.css`: responsive layout and visual design.
- `speaking-notes.js`: prepared speaking guides for all 18 offline topics.
- `practice.js`: speech capture, AI review, history, and dashboard.
- `neon.js`: keeps the browser and database in step.
- `server.js`: serves the app and connects to Neon and the AI providers using `.env`.
- `logo.svg`: logo and tab icon.
- `app.test.js`: automated checks.
- `app.js`: offline library, API requests, response validation, collection, clipboard, and UI state.

## API references

- https://ai.google.dev/api/generate-content
- https://ai.google.dev/gemini-api/docs/structured-output
- https://ai.google.dev/gemini-api/docs/api-key
- https://ai.google.dev/gemini-api/docs/pricing

## DeepSeek references

- https://api-docs.deepseek.com/
- https://api-docs.deepseek.com/guides/json_mode/
- https://api-docs.deepseek.com/guides/asr/
- https://api-docs.deepseek.com/quick_start/error_codes/

## Speak about a topic

Presentation is now the default format. Every newly generated topic includes a speaking guide: a simple explanation, three declarative points, an illustrative everyday example, and a sample speech assembled from an opening, the points, the example, and a closing. The speaking-time estimate uses the actual word count at roughly 110–150 words per minute; it is not a timer or a guarantee of duration. Copy the speech on its own, or copy the complete topic with its guide. Saved topics retain the guide and source provider.

Both providers generate the topic and guide in one request, with a 4096-token output limit. Extra talking points beyond three are dropped. AI results missing a valid guide are rejected without replacing the previous result. All 18 offline topics have topic-specific prepared notes; no provider request is needed. Offline format/depth selections adapt exploration questions, while the prepared speaking notes remain fixed and beginner-friendly.

Existing library saves receive their corresponding prepared notes when loaded. Older AI saves without guides remain accessible; connect a provider and click **Prepare speaking notes** to request a complete guide for the same title and category, then **Update saved topic** to retain it. No generic speech is substituted for an unrelated old topic.

## Chat about a topic

With an AI key set, click the chat icon in the bottom-right corner. Each message sends one request containing the current topic, its speaking notes, and up to 19 recent messages, so follow-up questions work. The coach is instructed to discuss only the current topic, speaking about it, and using this app, and to decline anything else. This is an instruction to the AI model, not a hard filter. Chat shares the 35-second timeout and five-second minimum interval with topic generation, and has no automatic retries. A failed message returns to the input box.

The conversation is held in page memory only. It clears on refresh or when a different topic opens, and it is not included in saved topics. Chat is unavailable in offline mode.

Run the automated checks with `node app.test.js` (Node.js 22 or newer).
