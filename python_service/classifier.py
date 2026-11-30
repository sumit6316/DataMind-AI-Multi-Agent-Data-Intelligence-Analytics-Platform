"""Loopback intent classification for the DataMind workspace."""
import re

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field

from agents.orchestrator import classify_local_intent


app = FastAPI(title="DataMind classifier", docs_url=None, redoc_url=None, openapi_url=None)


class RequestText(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    user_request: str = Field(min_length=1, max_length=16000)


@app.get("/health")
def health():
    return {"status": "ok", "service": "datamind-classifier"}


@app.post("/classify")
def classify(body: RequestText):
    if re.search(r"\b(profile|profiling|statistics|completeness|skewness)\b", body.user_request, re.I):
        return {"agent": "profile"}
    result = classify_local_intent({"user_request": body.user_request})
    return {"agent": result["selected_agent"]}
