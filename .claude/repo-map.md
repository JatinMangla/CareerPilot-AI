# Repo map — CareerPilot AI

<!-- GENERATED FILE. Do not edit by hand: node scripts/repo-map.mjs -->

_115 source files · 15 pages · 13 API routes · 19 AI tasks · generated 2027-01-02_

**Read this before exploring.** It is regenerated from the source, so it does not drift.
For import relationships see [docs/dep-graph.md](../docs/dep-graph.md).

## What this is

Single-user AI career copilot. Next.js 16 App Router + TypeScript + Tailwind 4, deployed on
Vercel. API routes are the entire backend. Google Gemini (free tier) is the sole AI
provider. User state lives in browser localStorage, mirrored to Upstash Redis for
cross-device sync.

## Tree

```
.
|-- .claude/   # Claude Code project configuration
|   |-- agents/
|   |   |-- ai-task-author.md
|   |   |-- prompt-auditor.md
|   |   |-- repo-navigator.md
|   |   `-- route-smoke.md
|   |-- commands/
|   |   |-- check.md
|   |   |-- map.md
|   |   |-- ship.md
|   |   `-- tokens.md
|   |-- repo-map.md
|   `-- settings.json
|-- agent/   # local Playwright auto-apply runner (separate install)
|   |-- README.md
|   |-- apply.mjs  (660)
|   |-- fields.mjs  (269)
|   |-- package.json
|   `-- test-fixture.html
|-- app/   # Next.js App Router — pages and API routes
|   |-- api/   # server endpoints (deploy as Vercel serverless functions)
|   |   |-- ai/
|   |   |   `-- route.ts  (138)
|   |   |-- alerts/
|   |   |   `-- route.ts  (17)
|   |   |-- auth/
|   |   |   |-- forgot/
|   |   |   |   `-- route.ts  (107)
|   |   |   |-- login/
|   |   |   |   `-- route.ts  (62)
|   |   |   |-- logout/
|   |   |   |   `-- route.ts  (32)
|   |   |   `-- verify/
|   |   |       `-- route.ts  (101)
|   |   |-- cron/
|   |   |   `-- daily-jobs/
|   |   |       `-- route.ts  (23)
|   |   |-- email/
|   |   |   `-- send/
|   |   |       `-- route.ts  (136)
|   |   |-- github/
|   |   |   `-- route.ts  (153)
|   |   |-- inbox/
|   |   |   `-- sync/
|   |   |       `-- route.ts  (209)
|   |   |-- jobs/
|   |   |   `-- route.ts  (261)
|   |   |-- parse-resume/
|   |   |   `-- route.ts  (67)
|   |   `-- state/
|   |       `-- route.ts  (196)
|   |-- apply/
|   |   `-- page.tsx  (98)
|   |-- evolve/
|   |   `-- page.tsx  (321)
|   |-- github/
|   |   `-- page.tsx  (243)
|   |-- inbox/
|   |   `-- page.tsx  (589)
|   |-- interview/
|   |   `-- page.tsx  (454)
|   |-- jobs/
|   |   `-- page.tsx  (932)
|   |-- login/
|   |   `-- page.tsx  (237)
|   |-- outreach/
|   |   `-- page.tsx  (503)
|   |-- practice/
|   |   `-- page.tsx  (299)
|   |-- profile/
|   |   `-- page.tsx  (201)
|   |-- referrals/
|   |   `-- page.tsx  (375)
|   |-- resume/
|   |   `-- page.tsx  (568)
|   |-- tailor/
|   |   `-- page.tsx  (411)
|   |-- validate/
|   |   `-- page.tsx  (316)
|   |-- error.tsx  (45)
|   |-- globals.css
|   |-- icon.svg
|   |-- layout.tsx  (39)
|   |-- manifest.ts  (16)
|   |-- not-found.tsx  (16)
|   `-- page.tsx  (342)
|-- components/   # shared client components
|   |-- apply/
|   |   |-- ApplyKits.tsx  (754)
|   |   |-- ApplyStatusBoard.tsx  (145)
|   |   |-- AutoPilot.tsx  (1069)
|   |   `-- ConfirmSubmitted.tsx  (98)
|   |-- CopyButton.tsx  (42)
|   |-- Icon.tsx  (41)
|   |-- JobAlerts.tsx  (76)
|   |-- Pager.tsx  (123)
|   |-- PeopleYouKnow.tsx  (162)
|   |-- RunProgress.tsx  (27)
|   |-- Shell.tsx  (257)
|   |-- SyncProvider.tsx  (165)
|   |-- UndoToast.tsx  (38)
|   `-- UsageBanner.tsx  (43)
|-- docs/   # generated documentation
|   |-- PROJECT-STATUS.md
|   `-- dep-graph.md
|-- lib/   # domain logic, AI provider, storage, auth
|   |-- pdf/   # react-pdf resume templates
|   |   `-- resumeDoc.tsx  (281)
|   |-- aiCache.ts  (61)
|   |-- aiClient.ts  (218)
|   |-- applyStatus.ts  (223)
|   |-- ats.ts  (225)
|   |-- auth.ts  (158)
|   |-- claimCheck.ts  (120)
|   |-- claudePrompt.ts  (110)
|   |-- clipboard.ts  (36)
|   |-- companyBoards.ts  (587)
|   |-- connections.ts  (148)
|   |-- digest.ts  (96)
|   |-- gemini.ts  (695)
|   |-- himalayas.ts  (137)
|   |-- inboxFilters.ts  (73)
|   |-- jobFilters.ts  (372)
|   |-- jobScore.ts  (160)
|   |-- jobSearch.ts  (127)
|   |-- kv.ts  (280)
|   |-- mail.ts  (27)
|   |-- openTabs.ts  (56)
|   |-- otp.ts  (51)
|   |-- outcomes.ts  (266)
|   |-- pdfText.ts  (56)
|   |-- pool.ts  (87)
|   |-- prompts.ts  (821)
|   |-- quota.ts  (85)
|   |-- rateLimit.ts  (79)
|   |-- roleSuggestions.ts  (88)
|   |-- runDigest.ts  (126)
|   |-- safeUrl.ts  (16)
|   |-- session.ts  (64)
|   |-- stableJson.ts  (22)
|   |-- store.ts  (827)
|   |-- syncMerge.ts  (227)
|   |-- today.ts  (177)
|   |-- types.ts  (384)
|   |-- undo.ts  (38)
|   `-- useCancellable.ts  (26)
|-- scripts/   # repo tooling — run with plain node, no npm
|   |-- hooks/
|   |   |-- after-edit.mjs  (63)
|   |   `-- guard-bash.mjs  (94)
|   |-- lib/   # shared scanner used by every script
|   |   `-- scan.mjs  (318)
|   |-- ai-cost.mjs  (334)
|   |-- check.mjs  (82)
|   |-- dep-graph.mjs  (165)
|   |-- doctor.mjs  (181)
|   |-- gemini-models.mjs  (161)
|   |-- repo-map.mjs  (231)
|   |-- test.mjs  (107)
|   |-- token-budget.json
|   `-- tree.mjs  (97)
|-- tests/
|   |-- agentFields.test.mjs  (68)
|   |-- applyStatus.test.mjs  (113)
|   |-- connections.test.mjs  (52)
|   |-- digest.test.mjs  (48)
|   |-- gemini.test.mjs  (174)
|   |-- helpers.mjs  (10)
|   |-- himalayas.test.mjs  (90)
|   |-- jobFilters.test.mjs  (126)
|   |-- outcomes.test.mjs  (50)
|   |-- pdfAndTabs.test.mjs  (39)
|   |-- scoring.test.mjs  (173)
|   |-- store.test.mjs  (133)
|   |-- syncMerge.test.mjs  (97)
|   `-- today.test.mjs  (81)
|-- .gitignore
|-- .nvmrc
|-- CLAUDE.md
|-- README.md
|-- next.config.mjs  (40)
|-- package.json
|-- postcss.config.mjs  (9)
|-- proxy.ts  (99)
|-- tsconfig.json
`-- vercel.json
```

## Pages

| URL | File | Lines |
| --- | --- | --- |
| `/` | [app/page.tsx](../app/page.tsx) | 342 |
| `/apply` | [app/apply/page.tsx](../app/apply/page.tsx) | 98 |
| `/evolve` | [app/evolve/page.tsx](../app/evolve/page.tsx) | 321 |
| `/github` | [app/github/page.tsx](../app/github/page.tsx) | 243 |
| `/inbox` | [app/inbox/page.tsx](../app/inbox/page.tsx) | 589 |
| `/interview` | [app/interview/page.tsx](../app/interview/page.tsx) | 454 |
| `/jobs` | [app/jobs/page.tsx](../app/jobs/page.tsx) | 932 |
| `/login` | [app/login/page.tsx](../app/login/page.tsx) | 237 |
| `/outreach` | [app/outreach/page.tsx](../app/outreach/page.tsx) | 503 |
| `/practice` | [app/practice/page.tsx](../app/practice/page.tsx) | 299 |
| `/profile` | [app/profile/page.tsx](../app/profile/page.tsx) | 201 |
| `/referrals` | [app/referrals/page.tsx](../app/referrals/page.tsx) | 375 |
| `/resume` | [app/resume/page.tsx](../app/resume/page.tsx) | 568 |
| `/tailor` | [app/tailor/page.tsx](../app/tailor/page.tsx) | 411 |
| `/validate` | [app/validate/page.tsx](../app/validate/page.tsx) | 316 |

## API routes

| URL | File | Auth | Talks to |
| --- | --- | --- | --- |
| `/api/ai` | [app/api/ai/route.ts](../app/api/ai/route.ts) | cookie | Gemini |
| `/api/alerts` | [app/api/alerts/route.ts](../app/api/alerts/route.ts) | cookie | — |
| `/api/auth/forgot` | [app/api/auth/forgot/route.ts](../app/api/auth/forgot/route.ts) | public | Upstash Redis, Resend |
| `/api/auth/login` | [app/api/auth/login/route.ts](../app/api/auth/login/route.ts) | public | — |
| `/api/auth/logout` | [app/api/auth/logout/route.ts](../app/api/auth/logout/route.ts) | public | — |
| `/api/auth/verify` | [app/api/auth/verify/route.ts](../app/api/auth/verify/route.ts) | public | — |
| `/api/cron/daily-jobs` | [app/api/cron/daily-jobs/route.ts](../app/api/cron/daily-jobs/route.ts) | public | — |
| `/api/email/send` | [app/api/email/send/route.ts](../app/api/email/send/route.ts) | cookie | Gmail SMTP |
| `/api/github` | [app/api/github/route.ts](../app/api/github/route.ts) | cookie | GitHub API |
| `/api/inbox/sync` | [app/api/inbox/sync/route.ts](../app/api/inbox/sync/route.ts) | cookie | Gmail IMAP |
| `/api/jobs` | [app/api/jobs/route.ts](../app/api/jobs/route.ts) | cookie | Adzuna, OpenWeb Ninja |
| `/api/parse-resume` | [app/api/parse-resume/route.ts](../app/api/parse-resume/route.ts) | cookie | file parsing |
| `/api/state` | [app/api/state/route.ts](../app/api/state/route.ts) | cookie | Upstash Redis |

Write endpoints use **POST, never PUT** — this Vercel deployment returns 405 on PUT
before the handler runs.

## AI tasks

All of them run through [app/api/ai/route.ts](../app/api/ai/route.ts), which looks the task
up in [lib/prompts.ts](../lib/prompts.ts). `tier` picks the Gemini model chain in
[lib/gemini.ts](../lib/gemini.ts): `fast` = classification, `standard` = most work,
`deep` = text that reaches an employer.

| Task | Mode | Tier | Max out | Cache | Called from |
| --- | --- | --- | --- | --- | --- |
| `improve_resume` | stream | deep | 32000 | — | `app/resume/page.tsx` |
| `validate_resume` | json | standard | 8000 | 86400s | `app/validate/page.tsx` |
| `tailor_plan` | json | standard | 8000 | — | `app/tailor/page.tsx` |
| `apply_tailor` | stream | deep | 32000 | — | `app/tailor/page.tsx` |
| `find_jobs` | json | standard | 16000 | — | `app/jobs/page.tsx` |
| `analyze_jobs` | json | standard | 16000 | 21600s | `app/jobs/page.tsx` |
| `auto_tailor` | json | deep | 20000 | — | `components/apply/AutoPilot.tsx` |
| `merge_claims` | stream | deep | 20000 | — | `components/apply/AutoPilot.tsx` |
| `prepare_application` | json | standard | 8000 | — | `components/apply/ApplyKits.tsx` |
| `interview_turn` | stream | fast | 4000 | — | `app/interview/page.tsx` |
| `interview_feedback` | stream | standard | 8000 | — | `app/interview/page.tsx` |
| `practice_question` | json | standard | 8000 | — | `app/practice/page.tsx` |
| `review_solution` | json | standard | 8000 | — | `app/practice/page.tsx` |
| `compose_email` | json | standard | 8000 | — | `app/outreach/page.tsx` |
| `referral_plan` | json | deep | 12000 | — | `app/referrals/page.tsx` |
| `github_review` | json | deep | 20000 | 21600s | `app/github/page.tsx` |
| `classify_inbox` | json | fast | 8000 | 604800s | `app/inbox/page.tsx` |
| `merge_strategies` | json | standard | 8000 | — | `app/evolve/page.tsx` |
| `meta_optimize` | json | deep | 12000 | — | `app/evolve/page.tsx` |

Adding a task means touching four things: the registry entry in `lib/prompts.ts`, its
`schema` (Gemini rejects `additionalProperties` — see `toGeminiSchema`), its `tier`, and
the `jsonTask`/`streamTask` call in the page. Run `node scripts/ai-cost.mjs` after.

## Modules

| File | Lines | Exports | Imported by |
| --- | --- | --- | --- |
| [app/error.tsx](../app/error.tsx) | 45 | Error | 0 |
| [app/layout.tsx](../app/layout.tsx) | 39 | metadata, viewport | 0 |
| [app/manifest.ts](../app/manifest.ts) | 16 | manifest | 0 |
| [app/not-found.tsx](../app/not-found.tsx) | 16 | NotFound | 0 |
| [components/CopyButton.tsx](../components/CopyButton.tsx) | 42 | CopyButton | 6 |
| [components/Icon.tsx](../components/Icon.tsx) | 41 | Icon, IconName | 1 |
| [components/JobAlerts.tsx](../components/JobAlerts.tsx) | 76 | JobAlerts | 1 |
| [components/Pager.tsx](../components/Pager.tsx) | 123 | Pager, usePaged | 7 |
| [components/PeopleYouKnow.tsx](../components/PeopleYouKnow.tsx) | 162 | PeopleYouKnow | 1 |
| [components/RunProgress.tsx](../components/RunProgress.tsx) | 27 | RunProgress | 4 |
| [components/Shell.tsx](../components/Shell.tsx) | 257 | Shell | 1 |
| [components/SyncProvider.tsx](../components/SyncProvider.tsx) | 165 | SyncBadge, SyncProvider | 1 |
| [components/UndoToast.tsx](../components/UndoToast.tsx) | 38 | UndoToast | 1 |
| [components/UsageBanner.tsx](../components/UsageBanner.tsx) | 43 | UsageBanner | 1 |
| [components/apply/ApplyKits.tsx](../components/apply/ApplyKits.tsx) | 754 | ApplyKits | 1 |
| [components/apply/ApplyStatusBoard.tsx](../components/apply/ApplyStatusBoard.tsx) | 145 | ApplyStatusBoard | 1 |
| [components/apply/AutoPilot.tsx](../components/apply/AutoPilot.tsx) | 1069 | AutoPilot | 1 |
| [components/apply/ConfirmSubmitted.tsx](../components/apply/ConfirmSubmitted.tsx) | 98 | ConfirmSubmitted, PendingConfirm | 2 |
| [lib/aiCache.ts](../lib/aiCache.ts) | 61 | cacheKey, readCache, writeCache | 1 |
| [lib/aiClient.ts](../lib/aiClient.ts) | 218 | AiMeta, IncompleteStreamError, StreamOptions, TaskOptions, jsonTask, streamTask | 13 |
| [lib/applyStatus.ts](../lib/applyStatus.ts) | 223 | ApplyStage, ApplySummary, NextAction, StageInfo, applySummary, kitStage, nextApplyAction, queueStage, +1 | 3 |
| [lib/ats.ts](../lib/ats.ts) | 225 | AtsInfo, AtsKind, atsBadgeTone, detectAts, isVerifiedSource | 5 |
| [lib/auth.ts](../lib/auth.ts) | 158 | OTP_COOKIE, OTP_MAX_ATTEMPTS, SESSION_COOKIE, SESSION_MAX_AGE_MS, SessionInfo, createSessionToken, generateNonce, generateOtpCode, +6 | 9 |
| [lib/claimCheck.ts](../lib/claimCheck.ts) | 120 | ClaimReport, confirmMarkers, describeClaims, newClaims | 4 |
| [lib/claudePrompt.ts](../lib/claudePrompt.ts) | 110 | ClaudePromptInput, buildClaudeStrategyPrompt | 1 |
| [lib/clipboard.ts](../lib/clipboard.ts) | 36 | copyText | 2 |
| [lib/companyBoards.ts](../lib/companyBoards.ts) | 587 | BoardListing, COMPANY_BOARDS, CompanyBoard, htmlToText, jdExcerpt, matchesQuery, matchesRole, searchCompanyBoards | 4 |
| [lib/connections.ts](../lib/connections.ts) | 148 | ContactIndex, askPlan, contactsAt, indexContacts, parseConnections | 3 |
| [lib/digest.ts](../lib/digest.ts) | 96 | DigestItem, MAX_ITEMS, buildDigest, pickNew | 1 |
| [lib/gemini.ts](../lib/gemini.ts) | 695 | Generated, STREAM_ERROR, STREAM_META, Tier, geminiJson, geminiStream, geminiText, pacificDay, +2 | 1 |
| [lib/himalayas.ts](../lib/himalayas.ts) | 137 | HimalayasListing, coversLocation, requestCount, searchHimalayas, toListing | 1 |
| [lib/inboxFilters.ts](../lib/inboxFilters.ts) | 73 | LOCAL_SUMMARY, isTransactional, needsSorting, trimForStorage | 1 |
| [lib/jobFilters.ts](../lib/jobFilters.ts) | 372 | BLOCKED_JOB_HOSTS, INDIA_RE, MAX_SAVED_JOBS, PER_COMPANY, countryCode, dedupeJobs, fingerprint, isBlockedListing, +8 | 15 |
| [lib/jobScore.ts](../lib/jobScore.ts) | 160 | QuickScore, quickScore, requiredYears | 2 |
| [lib/jobSearch.ts](../lib/jobSearch.ts) | 127 | BOARD_DEADLINE_MS, Listing, clean, failureLog, fromBoard, fromHimalayas | 3 |
| [lib/kv.ts](../lib/kv.ts) | 280 | casWrite, clearAll, deleteField, deleteKey, expire, getMany, getString, hgetallRaw, +10 | 8 |
| [lib/mail.ts](../lib/mail.ts) | 27 | sendOwnerMail | 3 |
| [lib/openTabs.ts](../lib/openTabs.ts) | 56 | OpenResult, TAB_BATCH, blockedHint, openTabs | 2 |
| [lib/otp.ts](../lib/otp.ts) | 51 | OTP_TTL_SEC, OtpResult, issueOtp, verifyOtp | 2 |
| [lib/outcomes.ts](../lib/outcomes.ts) | 266 | BreakdownRow, Funnel, TrackedApplication, applicationStamp, applicationsAt, appliedJobs, breakdown, channelOf, +8 | 7 |
| [lib/pdf/resumeDoc.tsx](../lib/pdf/resumeDoc.tsx) | 281 | ResumeTemplate, buildLetterPdf, buildResumePdf, downloadBlob, parseResume | 6 |
| [lib/pdfText.ts](../lib/pdfText.ts) | 56 | pdfSafe, stripMarkdown | 1 |
| [lib/pool.ts](../lib/pool.ts) | 87 | AI_CONCURRENCY, PoolOutcome, mapPool | 4 |
| [lib/prompts.ts](../lib/prompts.ts) | 821 | SYSTEM_BASE, TaskDef, TaskTier, systemBase, tasks | 1 |
| [lib/quota.ts](../lib/quota.ts) | 85 | QuotaInfo, quota | 4 |
| [lib/rateLimit.ts](../lib/rateLimit.ts) | 79 | RateLimitResult, clientIp, rateLimit, rateLimitPair | 3 |
| [lib/roleSuggestions.ts](../lib/roleSuggestions.ts) | 88 | roleSuggestions, searchVariants | 2 |
| [lib/runDigest.ts](../lib/runDigest.ts) | 126 | DigestResult, appUrlFor, runDigest | 2 |
| [lib/safeUrl.ts](../lib/safeUrl.ts) | 16 | safeHref | 7 |
| [lib/session.ts](../lib/session.ts) | 64 | currentEpoch, requireSession, revokeAllSessions, revokeSession | 11 |
| [lib/stableJson.ts](../lib/stableJson.ts) | 22 | stableStringify | 4 |
| [lib/store.ts](../lib/store.ts) | 827 | defaultProfile, defaultStats, defaultStrategy, keepVersions, store, sync | 22 |
| [lib/syncMerge.ts](../lib/syncMerge.ts) | 227 | COLLECTION_ID, Envelope, IncomingEntry, ListPatch, MAX_CLOCK_SKEW_MS, Resolution, TOMBSTONE_TTL_MS, Tombstones, +7 | 2 |
| [lib/today.ts](../lib/today.ts) | 177 | TodayInput, TodayItem, appliedKeys, buildToday | 3 |
| [lib/types.ts](../lib/types.ts) | 384 | AutoTailorPlan, Contact, DismissedJob, ImprovementBrief, InboxCursor, InboxMessage, Job, MailCategory, +23 | 26 |
| [lib/undo.ts](../lib/undo.ts) | 38 | UndoOffer, clearUndo, offerUndo, subscribeUndo | 7 |
| [lib/useCancellable.ts](../lib/useCancellable.ts) | 26 | useCancellable | 4 |
| [next.config.mjs](../next.config.mjs) | 40 | — | 0 |
| [postcss.config.mjs](../postcss.config.mjs) | 9 | — | 0 |
| [proxy.ts](../proxy.ts) | 99 | config, proxy | 0 |
| [tests/agentFields.test.mjs](../tests/agentFields.test.mjs) | 68 | — | 0 |
| [tests/applyStatus.test.mjs](../tests/applyStatus.test.mjs) | 113 | — | 0 |
| [tests/connections.test.mjs](../tests/connections.test.mjs) | 52 | — | 0 |
| [tests/digest.test.mjs](../tests/digest.test.mjs) | 48 | — | 0 |
| [tests/gemini.test.mjs](../tests/gemini.test.mjs) | 174 | — | 0 |
| [tests/helpers.mjs](../tests/helpers.mjs) | 10 | lib | 12 |
| [tests/himalayas.test.mjs](../tests/himalayas.test.mjs) | 90 | — | 0 |
| [tests/jobFilters.test.mjs](../tests/jobFilters.test.mjs) | 126 | — | 0 |
| [tests/outcomes.test.mjs](../tests/outcomes.test.mjs) | 50 | — | 0 |
| [tests/pdfAndTabs.test.mjs](../tests/pdfAndTabs.test.mjs) | 39 | — | 0 |
| [tests/scoring.test.mjs](../tests/scoring.test.mjs) | 173 | — | 0 |
| [tests/store.test.mjs](../tests/store.test.mjs) | 133 | — | 0 |
| [tests/syncMerge.test.mjs](../tests/syncMerge.test.mjs) | 97 | — | 0 |
| [tests/today.test.mjs](../tests/today.test.mjs) | 81 | — | 0 |

## Commands

```bash
node scripts/check.mjs            # typecheck + token budget + build
node scripts/check.mjs --fast     # skip the build
node scripts/doctor.mjs           # which features are configured, and what breaks
node scripts/ai-cost.mjs          # per-task token cost table
node scripts/dep-graph.mjs --who lib/store.ts   # what imports one file
node scripts/repo-map.mjs         # regenerate this file
node node_modules/next/dist/bin/next dev        # run the app
```

`npm` works from PowerShell but **fails from bash** on this machine (nvm symlink into
another Windows account → `EPERM lstat 'C:\Users\Administrator'`). `next lint` has no
config and drops into an interactive prompt — do not run it.

