# Offline analytics and SQL

## Source review

| Reference and pinned source | What was inspected | Integration decision |
| --- | --- | --- |
| 2 · [Data Analytics Skills](https://github.com/nimrodfisher/data-analytics-skills/tree/9449d363e1ae43cf1706c73bebc16774e339c427) · MIT | README, license, programmatic EDA and visualization-builder instructions, script and reference layout. The skills connect chart choice to analytical intent and require computing data quality before interpreting it. | Installed both development skills. The application uses its existing typed profiler and chart builder for all measurements and aggregations. |
| 4 · [Altimate SQL Translate](https://github.com/AltimateAI/altimate-code/tree/133940e80e423839447f37866a5f474f4812c52c/.opencode/skills/sql-translate) · MIT | README, license, skill and tool location. The workflow specifies a source and target, parses and converts SQL, and reviews unsupported constructs. | Installed the instructions. DataMind calls a local SQLGlot helper directly and exposes separate editable source and converted output in SQL Assistant. |
| 19 · [Defog SQLCoder](https://github.com/defog-ai/sqlcoder/tree/de7249834e4ff18cd43678254ace4b6f7858cf4b) · Apache-2.0 code | README, inference script, training/evaluation description and installation options. SQLCoder supplies schema metadata with the question. The upstream README lists CC BY-SA 4.0 weights. Accelerator and quantization requirements vary by checkpoint. | Reused schema grounding. There is no project-specific benchmark showing a specialized checkpoint improves the general local model here. SQLCoder weights are not provisioned by default. |
| 20 · [SQLGlot](https://github.com/tobymao/sqlglot/tree/c891883e936dbeae7fb8af84ec96d43ac4dcbda0) · MIT | README, public parse/transpile entry points, optimizer qualification logic, license and installation instructions. Scope resolution distinguishes physical tables, CTEs and derived tables. | The runtime pins 28.10.1, qualifies against user-supplied schema metadata and renders a selected dialect with unsupported-conversion errors enabled. SQLite additionally compiles against an empty replica of the schema. |
| 21 · [DuckDB](https://github.com/duckdb/duckdb/tree/9345a4d95c12ea6402115faaeca139fc4653c1c8) · MIT | README, license, embedded C example, extension system and security guidance. Its in-process analytical engine can introduce external file and extension capabilities. | The existing SQLite implementation already supports isolated reads over owned snapshots. A second query engine would add a new SQL surface and two sets of type semantics. |

## Existing dependency audit

Before this change, the SQL and visualization agents and cleaning recommendations explicitly rejected missing Gemini keys. SQL generation checked statement structure but did not compile it against the selected schema. The orchestrator's ambiguous intent, proposed cleaning rules and general chat used Gemini directly. Manual charting, profiling, CSV cleaning, and SQLite execution already ran locally. The optional Python classifier can recognize intents but cannot generate a chart, SQL query or chat response by itself.

The chat dispatcher handles explicit tool requests with local rules. For an ambiguous request, the optional Python classifier receives the current request text. Its HTTP(S) endpoint must use `127.0.0.1`, `localhost` or `[::1]`. The server rejects credentials, query strings, fragments and redirects. Invalid service URLs skip this provider before any request is sent. The gateway validates the returned agent, bounds execution time and handles cancellation and cooldowns. An unavailable classifier falls through to the language-provider chain. The standalone FastAPI entry points are `python_service/classifier.py` and `python_service/main.py`.

The language gateway now handles model selection and retries. SQL drafting validates the resulting query against the connection schema. The local grammar can draft single-table projections, counts, numeric aggregates, grouping, ordering and a simple comparison filter. Complex free-form requests depend on a healthy model. Suggested SQL always requires separate execution. PostgreSQL and MySQL connections remain schema-only.

Chart generation uses measured field types. The deterministic path relates chart shape to intent, such as a histogram of one numeric variable or a comparison by category. The chart worker computes every displayed value and applies its validation and display limits. Cleaning proposals use measured duplicates, missingness and numeric medians. Outlier flags prompt review. Chat can preview explicitly requested changes without writing a cleaned file. Profile interpretation selects from computed facts so it cannot invent numerical results.

## Local installation

From the repository root, provision the Python parser once. The package needs no model weights, GPU, key, or online service while running.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r python_service/requirements-sql.txt
.venv/bin/python -c 'import sqlglot; print(sqlglot.__version__)'
```

The server checks `DATAMIND_PYTHON`, then the repository's `.venv/bin/python`, then `python3`. On Windows, set `DATAMIND_PYTHON` to the full path of the virtual environment interpreter under `Scripts`. Install the same wheel from a local wheelhouse when provisioning disconnected hosts. A parser process receives only query text, dialect names and the permitted schema. It never opens the workspace database. When the package is missing, the SQL editor still validates the SQLite-compatible subset using an empty local database. Cross-dialect conversion needs the pinned parser. Database-specific function semantics still require testing in the target engine.

The installed Codex skills reside under `~/.codex/skills/{programmatic-eda,visualization-builder,sql-translate}` and are available on the next Codex turn. Their documentation and sample scripts are development aids. SQL execution uses the project's existing read-only subprocess with its deadline, heap ceiling and result limits.

## Verification

With the server key configured, a four-row synthetic sales fixture exercised each analytics capability once. The gateway reported Gemini for a bar chart of total amount by region. The chart worker returned West 14 and East 10. Gemini drafted the “print all id” query, and explicit SQLite execution returned `001`, `001`, `002`, `003`, preserving the text IDs. Cleaning used the rule fallback and identified one missing cell and one duplicate row. For a general question about observations and hypotheses, Gemini classified the intent and Ollama produced the answer. Provider names reflect the winning attempts in this run.

With the server key unset and the installed Qwen3 0.6B model running on loopback, “print all id” produced a single-column SQLite query in 4.43 seconds. “Average SepalLengthCm by Species” produced a grouped average in 3.96 seconds. Executing the two model-generated queries on four synthetic rows produced IDs 1–4 and group means of 3 and 9. Profile interpretation through Ollama selected the computed mean and median of 6. The tested chart prompt and cleaning recommendation used the rule fallback after local model validation. These are individual observations on the development machine.

With Gemini and Ollama both disabled, a separate HTTP test exercised SQL generation and execution, recommendations, chart construction and chat against a temporary owned workspace. An isolated Chrome session with external browser traffic blocked generated, executed and converted SQL through the editor, requested cleaning advice, charted group sums of 6 and 8 and returned a measured median of 4. The automated suite also sends malformed model proposals, checks unknown fields and user isolation, and exercises SQL review with the optional parser absent.
