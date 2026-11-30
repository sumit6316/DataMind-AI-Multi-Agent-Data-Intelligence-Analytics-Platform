# DataMind workspace verification

The checks below used isolated local databases and synthetic accounts, CSVs and documents. The live provider checks used the configured Gemini account. The development server and the optional Python classifier were also checked on their configured loopback ports.

## Workflow results

| Area | Result | Evidence |
| --- | --- | --- |
| Import and profile | Pass | Uploaded two files with the same name and separate IDs. Checked missing cells, duplicate rows, skewness, outlier flags and a leading-zero identifier. Malformed and header-only CSVs returned validation errors. A 16,000-row upload produced the expected row count. |
| Clean and export | Pass | Preview left the original intact. Applying the rules created a cleaned version with an audit. Downloading the original reproduced the original CSV. Reimporting the cleaned export preserved quoted delimiters, escaped quotes, missing fields and leading zeros. |
| Visualize | Pass | Opened all six chart types in Chrome. Exported the current filtered SVG and series CSV. The exported aggregate for the selected group matched the source rows. A live Gemini plot request produced a validated bar chart with the expected two groups. |
| SQL | Pass | Registered the cleaned CSV as SQLite, edited and executed a query, and checked actual rows. A live Gemini count query returned exactly three for a three-row source. Write statements and invalid queries failed. External schemas are labelled for generation only. |
| Document Intelligence | Pass | Uploaded a real two-page PDF. Live embeddings and retrieval supported an answer with a verified quote on page two. Clicking the citation selected the correct page and passage. Live summary, Spanish translation, five Q&A pairs and selected-passage explanation preserved the synthetic source facts. |
| Chat | Pass | A duplicate name required a choice. Profiling used the chosen ID. A live cleaning request produced a reviewable plan. A greeting sent with the Python classifier and Gemini enabled produced a reply and both messages persisted. Checked assistant handoff, cancellation, retry and unavailable historical document links. |
| Audio | Pass within tested scope | The live transcription provider accepted a connection. A simulated microphone and transcription stream exercised partial and final text, permission denial, file replay, clipboard copy, TXT export, Send to RAG and track cleanup on stop and navigation. Physical microphone capture and live speech recognition accuracy were outside this check. |
| Video | Pass with simulated provider | A synthetic MP4 went through pending, preview and download. A mocked SDK transport exercised real server persistence, a byte-identical download, failures and account isolation. The API rejected an unsupported upload. Paid live video generation was not exercised. |
| History and account | Pass | Checked 22 task records including a failed query, exact-task navigation and pagination. Renaming and deleting same-name files opened the correct records. After sign-out both session credential forms were revoked and the next account had its own empty history. |
| Persistence and failure handling | Pass | Restarted an isolated database and verified the saved result. Separate demo sessions received private sample files. Simulated overload, quota and network errors exercised model fallback and actionable error messages. |
| Older workspaces | Pass | Opened Overview first after a restart with a legacy stored profile. Verified profile migration, relocated CSV and SQLite recovery, PDF page recovery, concurrent changes and an absent cleaned copy. An uploaded original named `cleaned.csv` retained separate original and cleaned files. |

## Design review

The review covers the authenticated application. The four repositories are identified in [the design rationale](DESIGN.md).

| Delivery check | Result | Evidence |
| --- | --- | --- |
| Product identity and purpose | Pass | Existing DataMind name, destinations and analytic tasks drive the shell. The Overview file ledger, completeness breakdown and layered-sheet motif have documented roles. |
| Hierarchy and layout | Pass | A single sticky header, reserved desktop navigation column and independent account area frame the object-specific tool. The mobile drawer replaces the desktop navigation. Data tables scroll within their own regions. |
| Typography, color and elevation | Pass | Bricolage Grotesque and DM Sans distinguish headings from controls. Tabular numerals align data. Teal denotes actions, violet identifies AI features and errors have explicit labels. Dialogs and the assistant have the strongest elevation. |
| Copy and evidence | Pass | Counts and rates come from stored records. Completeness uses cells, duplicates use rows and statistical outliers appear as review flags. Samples are labelled. The application uses task-specific verbs for editing, preview, execution and export. |
| Motion | Pass | The route transition lasts 220 ms. The small Overview accent pauses offscreen. Chrome confirmed system and saved reduced-motion settings survive navigation and reload. |
| Navigation and overlays | Pass | Exercised the desktop rail, mobile drawer, command palette, search result, assistant handoff, shortcut and upload controls. Escape dismissed the modal. Reload retained the user session and selected route. |
| Responsive layout | Pass | Opened all ten destinations at 320, 375, 768, 1024 and 1440 CSS pixels. No horizontal page overflow or browser exceptions occurred in that run. A separate Overview render covered eight widths from 320 to 1920. |
| Accessible names, labels, landmarks and focus | Pass within tested scope | axe-core 4.14.1 reported zero WCAG A or AA violations in 36 Chrome scans. These covered all ten authenticated routes in both themes and eight additional states per theme, including dialogs, SQL forms, profiler tabs, translation and video. Profiler arrows and End changed the selected panel. No screen-reader session was performed. |
| Hallmark source and rendered checks | Pass | The app-screen floor check passed across 28 workspace source files. The final rendered Overview check passed at eight widths. The selector stroke measured 3.87:1 on the light surface and 5.16:1 on the dark surface. |
| Alerts, forms and recovery | Pass within tested scope | Upload validation, failed SQL, unavailable provider, denied microphone, task cancellation and missing source each yielded an explicit state. The media download test checked ownership. |
| Scope-specific exclusions | N/A | The authenticated tool has no testimonials, pricing, FAQ or marketing conversion flow. No customer, usage or performance claims were added. |

The primary text-to-surface contrast ratios are 17.74:1 in light mode and 14.37:1 in dark mode. Secondary text measures 6.18:1 and 8.46:1. White text on the teal primary action measures 6.18:1 and 6.52:1, respectively. The measurements use WCAG relative luminance and the actual theme token values. Separate browser samples of chart labels, the Overview quality ring, and assistant controls also exceeded 4.5:1 in both themes.

### Reference checklist for the authenticated workbench

| Rule | Assessment | Implementation or evidence |
| --- | --- | --- |
| R-01, gradients | Pass | The shell and action hierarchy use solid surface and button tokens. |
| R-02, punctuation | Pass | The app-screen text check passed. Statistics tables use a dash for an unavailable measurement. |
| R-03, overflow | Pass | The ten-route Chrome run checked document width at five viewport sizes. |
| R-04, icon purpose | Pass | File types, navigation destinations, microphone and citation actions retain distinct Lucide icons. |
| R-05, template layout | Pass | Each tool follows its content. The file ledger, schema editor and page reader have different structures. |
| R-06, typography | Pass | The display, body and technical text roles are documented in DESIGN.md. |
| R-07, grid motif | Pass | The small sheet motif sits inside the Overview banner, clear of the file ledger. |
| R-08, arrows | Pass | Navigation links and page controls use directional icons. Editing and tool actions have their own labels. |
| R-09, badges | Pass | Sample and task status labels identify the provenance or state of actual records. |
| R-10, glass | Pass | The header, navigation, inspector and tool surfaces are opaque. |
| R-11, corners | Pass | Controls, panels, graphic marks and the quality ring have separate radii. |
| R-12, shadows | Pass | Shadow belongs to temporary surfaces such as the menu and assistant. |
| R-13, glow | Pass | Data panels and the ledger use neutral separators. |
| R-14, repeated cards | Pass | Aligned metrics support comparison. Dataset actions occupy rows and quality uses a labelled chart. |
| R-15, actions | Pass | Controls name their effects, including Import a file, Generate SQL and Export Series CSV. |
| R-16, marketing copy | Pass | Tool headers describe what the analyst can do with a file or query. |
| R-17, statistics | Pass | Checked aggregate counts against fixture-level rows, cells and source pages. |
| R-18, testimonials | N/A | No testimonials appear in the workspace. |
| R-19, motion | Pass | A short route transition, a visibility-aware Overview motif and an explicit reduced-motion setting have distinct purposes. |
| R-20, identity | Design judgement | The same dataset ID and version connect the ledger, profiling, chart, SQL and contextual assistant flows. |
| R-21, themes | Pass | Both themes persisted across reload and received the same accessibility scans. |
| R-22, illustration | Pass | The small layered-sheet mark belongs to the Overview. |
| R-23, provenance | Pass | The brief specified the product, navigation and sample-data requirements. Account avatars use initials. |
| R-24, navigation targets | Pass | Every sidebar destination and the command palette's dataset result opened the intended route. |
| R-25, contrast | Pass within measurements | See the rendered ratios, axe scope and chart-label checks above. |
| R-26, controls | Pass within exercised flows | See the module-by-module results and the live-versus-simulated media distinction above. |
| R-27, states | Pass | Exercised empty history, pending work, provider failure, invalid input, cancellation and success. |
| R-28, FAQ | N/A | No FAQ appears in the workspace. |
| R-29, palette | Pass | Teal signals primary actions. The project brief supplies violet for AI and red for errors or removal. |
| R-30, visual direction | Design judgement | The authenticated tools are composed around real application objects and the DataMind brief. |
| R-31, rationale | Pass | DESIGN.md records type, color, spacing, navigation, chart and motion choices. |
| R-32, keyboard | Pass within exercised flows | Checked search, route selection, native dialogs, Escape, arrow-key tabs and focused SQL results. |
| R-33, implementation | Pass | Components, styles and workflow code live in the project, and the production build serves them directly. |
| R-34, theme integrity | Pass within sampled states | Both themes were inspected in Chrome, including SVG chart labels and dialogs. |
| R-35, execution | Pass within documented coverage | Built and ran the production app, opened every destination, and exercised the data, document, media and account workflows above. |
| R-36, product claims | Pass | Settings reports configuration separately from actual provider request outcomes. |
| R-37, direction | Pass | The supplied product brief and DESIGN.md establish the workbench's audience and visual direction. |
| R-38, sample content | Pass | Each private demo receives labelled sample files. A new registered account starts independently. |
| R-39, accessibility | Pass within documented coverage | Native dialogs and form controls, labelled buttons, visible focus, reduced motion and the 36-scan review cover the main interactions. |
| R-40, delivery | Pass within documented coverage | The built route chunks load on demand. Media previews reserve their dimensions. The report includes only measurements taken from the code or rendered app. |

The AntiSlopUI code checks apply to the React and Express stack. The shell has named navigation, a header, a main region and an account footer. The search combobox exposes its active result and listbox, and native modal dialogs own focus. Browser code accesses the same-origin application API. Provider credentials remain on the server. Shared catalogs use a bounded, session-scoped in-memory cache with write invalidation. React text rendering handles uploaded text and provider responses. The application relies on the actual server for task results and authorization.

## Repeatable checks

```sh
npm run lint
npm test
npm run test:workflows
npm run build
```

`lint` runs TypeScript with `--noEmit`. Type checking, all 33 tests in six files, the restart workflow suite and the production build passed. The workflow suite creates a disposable database, starts a real server, exercises its authenticated endpoints and restarts it to check persistence. The standalone service, live Gemini calls and browser interactions above are separate checks.

Older records can only reopen source files that still exist. An image-only PDF requires OCR before text retrieval. Gemini availability depends on the selected model, project access and quota.
