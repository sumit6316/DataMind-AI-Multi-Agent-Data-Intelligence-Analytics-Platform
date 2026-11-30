"""
Specialized Python AI Agents for DataMind:
- Data Cleaning Agent (Pandas profiling, imputation, deduplication, IQR outliers)
- Visualization Agent (Pandas aggregation, binning, box-plot stats)
- SQL Agent (Read-only SQL validation & SQLite execution)
- RAG Agent (PyMuPDF extraction, chunking, lexical/vector retrieval)
"""
import io
import re
import sqlite3
from typing import Any, Dict, List, Optional


def run_cleaning_agent(
    csv_text: str,
    missing_strategy: str = "fill_median",
    remove_duplicates: bool = True,
    trim_whitespace: bool = True,
    outlier_strategy: str = "none",
) -> Dict[str, Any]:
    import pandas as pd

    df = pd.read_csv(io.StringIO(csv_text))
    before_rows = int(df.shape[0])
    before_missing = int(df.isna().sum().sum())
    before_dups = int(df.duplicated().sum())
    operations: List[Dict[str, Any]] = []

    if trim_whitespace:
        for col in df.select_dtypes(include=["object"]).columns:
            df[col] = df[col].apply(lambda x: x.strip() if isinstance(x, str) else x)
        operations.append({"operation": "Trim Whitespace", "detail": "Stripped surrounding spaces."})

    if remove_duplicates and before_dups > 0:
        df = df.drop_duplicates()
        operations.append({
            "operation": "Remove Duplicates",
            "detail": f"Removed {before_dups} duplicate row(s).",
            "affected_count": before_dups,
        })

    if missing_strategy == "drop_rows":
        before = len(df)
        df = df.dropna()
        operations.append({
            "operation": "Drop Missing Rows",
            "affected_count": before - len(df),
        })
    elif missing_strategy in ("fill_mean", "fill_median", "fill_mode"):
        for col in df.columns:
            if df[col].isna().sum() == 0:
                continue
            if pd.api.types.is_numeric_dtype(df[col]) and missing_strategy in ("fill_mean", "fill_median"):
                val = df[col].mean() if missing_strategy == "fill_mean" else df[col].median()
                df[col] = df[col].fillna(val)
            else:
                mode_vals = df[col].mode(dropna=True)
                fill_v = mode_vals.iloc[0] if len(mode_vals) > 0 else "Unknown"
                df[col] = df[col].fillna(fill_v)
        operations.append({
            "operation": "Impute Missing Values",
            "detail": f"Applied strategy: {missing_strategy}",
            "affected_count": before_missing,
        })

    if outlier_strategy in ("cap_iqr", "remove_iqr"):
        for col in df.select_dtypes(include=["number"]).columns:
            q1 = df[col].quantile(0.25)
            q3 = df[col].quantile(0.75)
            iqr = q3 - q1
            if iqr <= 0:
                continue
            low, high = q1 - 1.5 * iqr, q3 + 1.5 * iqr
            if outlier_strategy == "cap_iqr":
                df[col] = df[col].clip(lower=low, upper=high)
            else:
                df = df[(df[col] >= low) & (df[col] <= high)]
        operations.append({"operation": f"Outliers ({outlier_strategy})", "detail": "Applied 1.5xIQR bounds."})

    after_rows = int(df.shape[0])
    after_missing = int(df.isna().sum().sum())
    return {
        "before": {"rows": before_rows, "missing": before_missing, "duplicates": before_dups},
        "after": {"rows": after_rows, "missing": after_missing, "duplicates": int(df.duplicated().sum())},
        "operations_applied": operations,
        "cleaned_csv": df.to_csv(index=False),
    }


def run_visualization_agent(
    csv_text: str,
    chart_type: str,
    x_axis: str,
    y_axis: str,
    aggregation: str = "sum",
) -> Dict[str, Any]:
    import pandas as pd

    df = pd.read_csv(io.StringIO(csv_text))
    if x_axis not in df.columns or y_axis not in df.columns:
        raise ValueError(f"Columns {x_axis}/{y_axis} not found in CSV.")

    if chart_type == "scatter":
        pts = df[[x_axis, y_axis]].dropna().head(300)
        data = [{"x": float(r[x_axis]), "y": float(r[y_axis])} for _, r in pts.iterrows()]
        return {"chart_type": "scatter", "data": data}

    grouped = df.groupby(x_axis)[y_axis]
    if aggregation == "avg":
        series = grouped.mean()
    elif aggregation == "count":
        series = grouped.count()
    elif aggregation == "min":
        series = grouped.min()
    elif aggregation == "max":
        series = grouped.max()
    else:
        series = grouped.sum()

    data = [{"label": str(idx), "value": float(val)} for idx, val in series.items()]
    return {"chart_type": chart_type, "x_axis": x_axis, "y_axis": y_axis, "data": data}


def run_sql_agent(sqlite_path: str, sql: str) -> Dict[str, Any]:
    cleaned = sql.strip().rstrip(";")
    if not re.match(r"^(SELECT|WITH)\b", cleaned, re.IGNORECASE):
        raise ValueError("Only read-only SELECT or WITH queries are allowed.")
    forbidden = re.search(
        r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA|TRUNCATE)\b",
        cleaned,
        re.IGNORECASE,
    )
    if forbidden:
        raise ValueError(f"Forbidden SQL keyword detected: {forbidden.group(1)}")

    conn = sqlite3.connect(f"file:{sqlite_path}?mode=ro", uri=True)
    try:
        cur = conn.cursor()
        cur.execute(cleaned)
        columns = [desc[0] for desc in cur.description] if cur.description else []
        rows = [dict(zip(columns, row)) for row in cur.fetchmany(500)]
        return {"columns": columns, "rows": rows, "row_count": len(rows)}
    finally:
        conn.close()


def run_rag_agent(document_text: str, question: str) -> Dict[str, Any]:
    chunks: List[str] = []
    step = 700
    for i in range(0, len(document_text), step):
        chunks.append(document_text[i : i + 850])

    q_tokens = {t.lower() for t in re.findall(r"[a-zA-Z0-9]{3,}", question)}
    scored = []
    for idx, chunk in enumerate(chunks):
        c_lower = chunk.lower()
        hits = sum(1 for t in q_tokens if t in c_lower)
        score = hits / max(1, len(q_tokens))
        scored.append({"index": idx, "text": chunk, "score": round(score, 4)})

    scored.sort(key=lambda x: x["score"], reverse=True)
    top_chunks = scored[:4]
    return {"citations": top_chunks, "question": question}
