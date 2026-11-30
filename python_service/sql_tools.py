"""Validate a single query against supplied table metadata; never connect to user data."""
import json
import sys

try:
    import sqlglot
    from sqlglot import exp
    from sqlglot.optimizer.qualify import qualify
    from sqlglot.optimizer.scope import traverse_scope
except ImportError:
    print(json.dumps({"unavailable": True}))
    sys.exit(0)


def review(request):
    dialects = {"sqlite": "sqlite", "mysql": "mysql", "postgresql": "postgres"}
    source = dialects[request["source"]]
    target = dialects[request["target"]]
    statements = sqlglot.parse(request["sql"], read=source)
    if len(statements) != 1 or not isinstance(statements[0], exp.Query):
        raise ValueError("Enter one read-only SELECT query.")
    tree = statements[0]
    shape = {t["tableName"]: {c["name"]: c["type"] for c in t["columns"]} for t in request["schema"]}
    allowed = {name.casefold() for name in shape}
    tables = []
    for scope in traverse_scope(tree):
        for _, obj in scope.selected_sources.values():
            if isinstance(obj, exp.Table):
                if obj.db or obj.catalog or not isinstance(obj.this, exp.Identifier) or obj.name.casefold() not in allowed:
                    raise ValueError("Unknown table '" + obj.name[:64] + "'. Choose a table from the selected schema.")
                if obj.name not in tables:
                    tables.append(obj.name)
    # Qualify a copy so aliases, nested SELECTs and CTE scopes are checked while
    # a user's SELECT * and preferred spelling survive formatting/translation.
    qualify(tree.copy(), dialect=source, schema=shape, infer_schema=False, validate_qualify_columns=True)
    rendered = tree.sql(dialect=target, pretty=True, unsupported_level=sqlglot.ErrorLevel.RAISE)
    sqlglot.parse_one(rendered, read=target)
    steps = []
    for expression, description in [(exp.Join, "joins tables"), (exp.Where, "filters rows"),
                                    (exp.Group, "groups rows"), (exp.AggFunc, "computes aggregates"),
                                    (exp.Order, "sorts results"), (exp.Limit, "limits the output")]:
        if tree.find(expression):
            steps.append(description)
    explanation = "Reads " + (", ".join(tables) if tables else "the supplied expressions")
    if steps:
        explanation += " and " + ", ".join(steps)
    return {"sql": rendered, "explanation": explanation + "."}


try:
    print(json.dumps(review(json.load(sys.stdin))))
except Exception as error:
    print(json.dumps({"error": str(error).splitlines()[0][:220]}))
