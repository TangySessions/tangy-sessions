# 08 — AI / ML Architecture

**Tangy World has no machine learning and no large-language-model (LLM) integration.** No model SDK, no model API endpoint, no model key and no embedding store exists anywhere in `src/`, `supabase/` or `package.json`. Two features carry "AI" in their names. The public **Tangy Assistant** is a rule-based keyword matcher over 26 hand-written answers, and its UI says plainly that it is "not a trained AI". Its "request an agent" button hands the user to a real, human-staffed support conversation. The admin **Tangy AI** page is a disabled placeholder that documents a planned Edge Function `admin-ai`, which does not exist yet. This document describes both features as they really are and gives integration guidance (clearly marked as a recommendation) for adding an LLM later.

Last verified: 2026-12-10 against branch `feature/performance-seo-analytics`

## Contents

1. [Inventory](#1-inventory)
2. [Public Tangy Assistant (rule-based)](#2-public-tangy-assistant-rule-based)
3. [Escalation to human support](#3-escalation-to-human-support)
4. [Admin Tangy AI (planned)](#4-admin-tangy-ai-planned)
5. [Implemented vs planned](#5-implemented-vs-planned)
6. [Known limitations](#6-known-limitations)
7. [If an LLM is added later (recommendation)](#7-if-an-llm-is-added-later-recommendation)

---

## 1. Inventory

Search used: `openai|anthropic|claude|gemini|llm|gpt|embedding|huggingface|groq|mistral|ollama` across `src/`, `supabase/` and `package.json`. The only hits were comments (`src/services/aiSupportService.js` "future architecture", `_shared/ticketEmail.ts` "inline-image embedding").

| Feature | Classification | Model calls | Network | Status |
|---|---|---|---|---|
| Tangy Assistant (route `/ai` + floating launcher) | Rule-based / canned answers | 0 | None for answers. Escalation uses Supabase. | Implemented (rule-based) |
| "Request an agent" | Human support hand-off, not AI | 0 | Supabase RPC + table insert + Realtime | Implemented |
| Admin Tangy AI (`/admin-portal/ai`) | Placeholder | 0 | None | Planned |
| Recommendations, embeddings, search ranking, fraud scoring | — | — | — | Not present |

## 2. Public Tangy Assistant (rule-based)

### 2.1 Files

| File | Lines | Role |
|---|---|---|
| `src/components/ai/TangyAssistant.jsx` | 402 | Chat UI (`variant='page'` or `'floating'`), category picker, typing delay, message list, escalation panel |
| `src/components/ai/TangyAssistantLauncher.jsx` | 60 | Floating button; mounted once in `src/App.jsx:356` inside `GlobalOverlays`, and hidden on operational, portal, artist-workspace and booking pages |
| `src/pages/AIAssistantPage.jsx` | 37 | Full-page version at `/ai`; header reads "MOCK KNOWLEDGE-BASE GUIDE // NOT A TRAINED AI" |
| `src/components/ai/AgentRequestForm.jsx` | 175 | "REQUEST AN AGENT" form (see §3) |
| `src/services/aiSupportService.js` | 25 | Facade: `getCategories`, `getQuestionsForCategory`, `getAllQuestions`, `getAnswerById`, `askFreeText` |
| `src/data/mock/aiKnowledge.js` | 319 | Knowledge base: 9 categories, 26 entries, launch-mode overrides, `matchFreeText` |
| `src/services/messageService.js` + `src/data/mock/messages.js` + `src/data/mock/store.js` | — | Bot transcript persistence in `localStorage` (prefix `tangy_mock_`) |

### 2.2 Knowledge base

- **Categories** (`AI_CATEGORIES`): TICKETS, SESSIONS, ARTISTS, COLLABORATE, CREW, PRIVATE EVENTS, ARCHIVE, ABOUT TANGY, CONTACT.
- **Entries** (`KNOWLEDGE`, 26): each has `id`, `category`, `question`, `answer`, an optional `cta` (`{label, to}` internal route), optional `related` ids, and `keywords` used for matching.
- **Launch mode overrides** (`LAUNCH_ANSWERS`, `aiKnowledge.js:258`): while `LAUNCH_MODE` is on, selected answers (for example `sessions-next`, `artists-apply`, `crew-join`, `contact-general`) are replaced with "opens soon, email hello@tangysessions.com" text. This keeps the assistant from sending people to held features.
- The content is static: editing it means a code change and a redeploy. It is not managed through the CMS.

### 2.3 Matching logic

`matchFreeText(text)` in `src/data/mock/aiKnowledge.js`:

1. Lower-case the user text.
2. For every entry, for every keyword: if the text **contains** the keyword as a substring, add the keyword's word count to the score. Longer phrases therefore score higher.
3. Return the entry with the highest score if that score is above 0. Otherwise return `null`.

There is no stemming, no synonyms, no fuzzy matching, no ranking threshold beyond `> 0`, and no learning from use. On a miss, the assistant replies that it doesn't have enough information and offers the human hand-off. Answers appear after an artificial 400–700 ms "typing" delay (`withTyping` in `TangyAssistant.jsx`).

### 2.4 State and storage

| Data | Store | Notes |
|---|---|---|
| Assistant session id | `sessionStorage` key `tangy_ai_session_id` | One conversation per browser tab session |
| Bot transcript (greeting, questions, answers) | `localStorage` via the mock `messageService` (`tangy_mock_*`) | Never leaves the browser. Polled every 3 s, so a reply written by another tab shows up. |
| Escalated conversation | Supabase `conversations` / `messages` | Real data, governed by RLS; see §3 |

### 2.5 Interaction diagram

```mermaid
flowchart TD
  U["Visitor or patron"] --> L["TangyAssistantLauncher (all public pages)<br/>or /ai AIAssistantPage"]
  L --> TA["TangyAssistant.jsx"]
  TA -->|"pick category or question"| SVC["aiSupportService.js"]
  TA -->|"free text"| SVC
  SVC --> KB["aiKnowledge.js<br/>26 entries, 9 categories"]
  KB --> LM{"LAUNCH_MODE on?"}
  LM -->|"yes"| OV["apply LAUNCH_ANSWERS overrides"]
  LM -->|"no"| MT["matchFreeText keyword scoring"]
  OV --> MT
  MT -->|"score above 0"| ANS["Canned answer + CTA link + related questions"]
  MT -->|"no match"| MISS["No-information reply + offer human"]
  ANS --> MS["messageService mock<br/>localStorage tangy_mock_*"]
  MISS --> MS
  MS --> TA
  MISS --> AGF["AgentRequestForm"]
  TA -->|"REQUEST AN AGENT"| AGF
  AGF -->|"not signed in"| LOGIN["UserLoginModal, email OTP"]
  AGF -->|"signed in"| CONV["conversationService to chatService"]
  CONV --> RPC["RPC get_or_create_support_conversation"]
  CONV --> MSG[("messages table, RLS")]
  MSG --> INBOX["Admin console Messages inbox"]
  INBOX -->|"staff reply"| MSG
  MSG -->|"Realtime INSERT"| RTH["useConversationRealtime"]
  RTH --> TA
```

## 3. Escalation to human support

`AgentRequestForm.jsx` is the only part of the assistant that talks to the backend.

| Step | Behaviour | Where |
|---|---|---|
| 1 | The user picks a category, question and description, plus a priority (`low/normal/high`). Priority is kept client-side only; there is no priority column. | `AgentRequestForm.jsx` |
| 2 | Guests are sent to the email-OTP sign-in (`openLoginModal('TO MESSAGE THE TANGY TEAM')`). Their typed text stays in the form. | same |
| 3 | `conversationService.getOrCreateSupportConversation(categoryLabel)` → `rpc('get_or_create_support_conversation', { p_subject })`. A retry reuses the same open conversation. | `src/services/chatService.js:62`; migration `0008_conversations_and_assignments.sql` |
| 4 | `conversationService.sendMessage(id, { text })` inserts into `messages` under the user's JWT. | `chatService.js` |
| 5 | Staff with `messages.manage` see the thread in the admin Messages inbox and reply. | `src/admin/pages/MessagesPage.jsx` |
| 6 | Replies reach the widget through Realtime (`messages:<conversationId>` INSERT) via `useConversationRealtime`. The header switches to "Connected with Tangy Team". | `src/components/chat/useConversationRealtime.js` |
| Error | A fixed message (`SEND_FAILED`) is shown. Server error text is never rendered. | `AgentRequestForm.jsx` |

Messages are stored as plaintext in Postgres, protected by RLS and TLS. They are not end-to-end encrypted (`supabase/README.md`, messaging note).

## 4. Admin Tangy AI (planned)

| Aspect | Current state | Where |
|---|---|---|
| Route | `/admin-portal/ai`, guarded by permission `ai.use` (`P.AI`) | `src/admin/AdminApp.jsx`, `src/admin/rbac.js` |
| Permission | `ai.use` exists in the permission catalogue | `supabase/migrations/0017_admin_system.sql:104` |
| UI | Status badge "Not connected", **disabled** textarea and button, list of planned capabilities, "How it plugs in" steps. The page says: "No AI model is connected, so no answers are generated. Nothing on this page is AI output." | `src/admin/pages/AiPage.jsx` |
| Service seam | `aiService.isConfigured = false`; `ask()` always throws `AiNotConfiguredError` | `src/admin/aiService.js` |
| Planned capabilities | Summarize today's operations (`admin_dashboard_summary`, `staff_dashboard`); draft an event staff briefing (`events`, `event_assignments`, `event_tasks`); summarize a pending application (`applications_overview`); explain a report (`report_event_performance`, `report_revenue_by_month`) | `aiService.capabilities` |
| Backend | Planned Edge Function `admin-ai`. **Not present** in `supabase/functions/`. | — |

The intended design is documented in the header comment of `src/admin/aiService.js`. The function re-verifies `has_permission('ai.use')` under the caller's JWT, gathers context only through existing permission-checked RPCs and never with the service role, holds the model key as a function secret, writes `audit_logs` `ai.query`, cites its data sources, and labels output as generated.

## 5. Implemented vs planned

| Capability | Status | Evidence |
|---|---|---|
| Category / question picker with canned answers | Implemented | `TangyAssistant.jsx`, `aiKnowledge.js` |
| Free-text keyword matching | Implemented (rule-based) | `matchFreeText` |
| Launch-mode-aware answers | Implemented | `LAUNCH_ANSWERS` |
| Honest labelling ("not a trained AI") | Implemented | `AIAssistantPage.jsx:17,24`, `AgentRequestForm.jsx:89` |
| Local transcript persistence | Implemented (localStorage mock store) | `src/data/mock/store.js` |
| Hand-off to human support with live replies | Implemented | `AgentRequestForm.jsx`, `chatService.js`, Realtime |
| Escalation priority stored server-side | Planned (no column) | `AgentRequestForm.jsx` comment |
| CMS-managed knowledge base | Not implemented | — |
| Retrieval / embeddings / semantic search | Not implemented | Comment in `aiSupportService.js` only |
| LLM-generated answers (public) | Not implemented | — |
| Admin Tangy AI (`admin-ai` function, `aiService.ask`) | Planned | `aiService.js`, `AiPage.jsx` |
| `ai.use` permission | Implemented (catalogue only) | `0017_admin_system.sql:104` |
| Audit of AI queries (`ai.query`) | Planned | `aiService.js` comment |
| ML of any kind (recommendations, forecasting, fraud) | Not implemented | — |

## 6. Known limitations

- **Substring matching misfires.** Short keywords can match inside unrelated words, and wording that isn't in the keyword list never matches.
- **Mock storage in production paths.** The transcript uses the mock `messageService` and `localStorage`. It is per-device, can be cleared by the user, and the team cannot see it unless the user escalates. Audit finding M-10 covers mock/demo code in production paths.
- **Content drift.** Answers are hard-coded. When policies change (prices, refund rules, dates), `aiKnowledge.js` must be updated by hand.
- **No analytics** on unanswered questions, so gaps in the knowledge base are invisible.

## 7. If an LLM is added later (recommendation)

> **Recommendation, not current behaviour.** Nothing in this section exists in the code. It follows the seams already prepared in `src/admin/aiService.js` and `src/services/aiSupportService.js`.

```mermaid
flowchart LR
  UI["AiPage.jsx or TangyAssistant.jsx"] --> SEAM["aiService.ask or aiSupportService.askFreeText"]
  SEAM -->|"functions.invoke with user JWT"| EF["Edge Function admin-ai or public-assistant (new)"]
  EF -->|"caller JWT, has_permission ai.use"| RPC["Existing read RPCs and views (RLS-scoped)"]
  EF -->|"provider key from function secret"| LLM["LLM provider API"]
  EF --> AUD[("audit_logs ai.query")]
  EF -->|"answer + cited sources"| SEAM
```

| Integration point | Recommendation | Why |
|---|---|---|
| Where the model is called | A new Supabase Edge Function (`admin-ai`, and separately a public assistant function), invoked with `supabase.functions.invoke` | Keeps the provider key server-side, reuses the existing CORS (`_shared/cors.ts`) and secret handling |
| API keys | Store as a function secret (`supabase secrets set`). **Never** as a `VITE_*` variable. | Every `VITE_*` value is compiled into the public bundle. `vite.config.js` `assertNoSecretInBrowserEnv` only knows Supabase key shapes, so it would not catch an LLM key. |
| Data access | Query with the **caller's JWT** (as `admin-invite-user` does), never the service role. Fetch context only through existing RPCs/views (`admin_dashboard_summary`, `report_*`). | RLS then limits the model's context to what the caller may already see, so there is no prompt-driven privilege escalation. |
| Authorization | Re-check `has_permission('ai.use')` inside the function; add a public-assistant rate limit (none exists for Edge Functions today, audit M-04) | The UI guard is cosmetic |
| Public assistant grounding | Retrieve from the existing `aiKnowledge` entries (later: CMS tables) and answer only from them, falling back to the human hand-off | Avoids invented prices, dates or policies |
| PII | Do not send attendee emails, phones or message bodies unless needed; strip them in the function | Messages are plaintext and RLS-protected; sending them to a third party changes the privacy posture and should be added to the privacy policy |
| Audit and labelling | Write `audit_logs` (`ai.query`, metadata without content), and label output as generated in the UI | Already specified in `aiService.js` |
| CSP | Not needed: the browser only talks to `*.supabase.co`, which is already in `connect-src` | The model call is server-to-server |
| Failure mode | Keep `AiNotConfiguredError` / the keyword matcher as the fallback when the function or provider fails | Degrades gracefully |
