"""
DataMind Python FastAPI Multi-Agent Service
Modular FastAPI + LangGraph + Pandas/NumPy/Scikit-learn/PyMuPDF service implementing the five specialized DataMind agents.
Run independently with: uvicorn main:app --host 0.0.0.0 --port 8000
"""
import os
import io
import re
from typing import Any, Dict, Optional
from fastapi import FastAPI, HTTPException, UploadFile, File
from pydantic import BaseModel
from dotenv import load_dotenv

from agents.orchestrator import classify_intent_node, orchestrate_request
from agents.specialized_agents import (
    run_cleaning_agent,
    run_rag_agent,
    run_sql_agent,
    run_visualization_agent,
)

load_dotenv()

app = FastAPI(title="DataMind Python AI Services", version="1.0.0")


class CleanRequest(BaseModel):
    csv_text: str
    missing_strategy: str = "fill_median"
    remove_duplicates: bool = True
    trim_whitespace: bool = True
    outlier_strategy: str = "none"


class VizRequest(BaseModel):
    csv_text: str
    chart_type: str = "bar"
    x_axis: str
    y_axis: str
    aggregation: str = "sum"


class SqlValidateRequest(BaseModel):
    sql: str
    sqlite_path: Optional[str] = None


class RagRequest(BaseModel):
    document_text: str
    question: str


class OrchestrateRequest(BaseModel):
    user_request: str
    dataset_csv: Optional[str] = None
    document_text: Optional[str] = None
    sqlite_path: Optional[str] = None
    schema_summary: Optional[str] = None


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "datamind-python-agents",
        "gemini_configured": bool(os.getenv("GEMINI_API_KEY")),
    }


@app.post("/classify")
def classify(req: OrchestrateRequest) -> Dict[str, Any]:
    from agents.orchestrator import classify_local_intent
    routed = classify_local_intent({"user_request": req.user_request})
    return {"agent": routed.get("selected_agent", "general_analyst")}


@app.post("/orchestrate")
def orchestrate(req: OrchestrateRequest) -> Dict[str, Any]:
    result = orchestrate_request(
        {
            "user_request": req.user_request,
            "dataset_csv": req.dataset_csv,
            "document_text": req.document_text,
            "sqlite_path": req.sqlite_path,
            "schema_summary": req.schema_summary,
        }
    )
    return {
        "agent_used": result.get("selected_agent"),
        "reasoning": result.get("reasoning"),
        "reply": result.get("reply"),
        "artifact": result.get("artifact"),
    }


@app.post("/agents/clean")
def clean_csv(req: CleanRequest) -> Dict[str, Any]:
    return run_cleaning_agent(
        req.csv_text,
        req.missing_strategy,
        req.remove_duplicates,
        req.trim_whitespace,
        req.outlier_strategy,
    )


@app.post("/agents/clean/profile")
def profile_csv(req: CleanRequest) -> Dict[str, Any]:
    try:
        import pandas as pd
    except ImportError as exc:
        raise HTTPException(status_code=500, detail=f"Pandas not installed: {exc}")

    df = pd.read_csv(io.StringIO(req.csv_text))
    duplicates = int(df.duplicated().sum())
    missing = int(df.isna().sum().sum())
    total_cells = int(df.shape[0] * df.shape[1]) or 1
    completeness = round(((total_cells - missing) / total_cells) * 100, 2)

    columns = []
    for col in df.columns:
        series = df[col]
        col_info: Dict[str, Any] = {
            "name": str(col),
            "dtype": str(series.dtype),
            "missing": int(series.isna().sum()),
            "unique": int(series.nunique(dropna=True)),
        }
        if pd.api.types.is_numeric_dtype(series):
            clean_s = series.dropna()
            if len(clean_s) > 0:
                col_info["mean"] = float(clean_s.mean())
                col_info["median"] = float(clean_s.median())
                col_info["min"] = float(clean_s.min())
                col_info["max"] = float(clean_s.max())
        columns.append(col_info)

    return {
        "row_count": int(df.shape[0]),
        "col_count": int(df.shape[1]),
        "duplicate_rows": duplicates,
        "missing_cells": missing,
        "completeness_pct": completeness,
        "columns": columns,
    }


@app.post("/agents/visualize")
def visualize_csv(req: VizRequest) -> Dict[str, Any]:
    return run_visualization_agent(
        req.csv_text,
        req.chart_type,
        req.x_axis,
        req.y_axis,
        req.aggregation,
    )


@app.post("/agents/sql/validate")
def validate_sql(req: SqlValidateRequest) -> Dict[str, Any]:
    sql = req.sql.strip()
    if not re.match(r"^(SELECT|WITH)\b", sql, re.IGNORECASE):
        return {"valid": False, "error": "Only read-only SELECT or WITH statements are allowed."}
    forbidden = re.search(
        r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA|TRUNCATE)\b",
        sql,
        re.IGNORECASE,
    )
    if forbidden:
        return {"valid": False, "error": f"Forbidden keyword: {forbidden.group(1)}"}
    if req.sqlite_path:
        return {"valid": True, "cleaned_sql": sql, "execution": run_sql_agent(req.sqlite_path, sql)}
    return {"valid": True, "cleaned_sql": sql}


@app.post("/agents/rag/extract-pdf")
async def extract_pdf(file: UploadFile = File(...)) -> Dict[str, Any]:
    try:
        import fitz  # PyMuPDF
    except ImportError as exc:
        raise HTTPException(status_code=500, detail=f"PyMuPDF not installed: {exc}")

    content = await file.read()
    doc = fitz.open(stream=content, filetype="pdf")
    pages = [page.get_text("text") for page in doc]
    full_text = "\n\n".join(pages).strip()
    return {
        "filename": file.filename,
        "page_count": len(pages),
        "char_count": len(full_text),
        "text": full_text,
    }


@app.post("/agents/rag/retrieve")
def retrieve_rag(req: RagRequest) -> Dict[str, Any]:
    return run_rag_agent(req.document_text, req.question)
