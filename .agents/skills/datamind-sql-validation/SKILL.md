---
name: datamind-sql-validation
description: Change natural-language SQL, read-only review, dialect conversion or database execution in DataMind.
---

# Sql Validation

Trace server/agents/sqlAgent.ts, sqlReview.ts, sqlQuery.cjs and python_service/sql_tools.py. Provide the selected schema to generation. Parse and review output with SQLGlot when installed. Keep source SQL and converted SQL separately reviewable.

Resolve the authenticated connection server-side. A schema-only connection supports review. Run SQLite execution in its existing isolated worker with the timeout and row limit. Reject unknown columns and writes before execution.

Run tests/analytics-fallback.test.ts, tests/intelligence.test.ts and the HTTP workflow. Try a projection, group aggregate and schema correction, plus a schema-only connection. Confirm usable behavior with SQLGlot absent.
