"""
DataMind Python AI Orchestrator using LangGraph StateGraph (with direct routing fallback).
Interprets natural-language requests, classifies intent through the DataMind gateway, routes to the
appropriate specialized agent (data_cleaning, visualization, sql, rag, general_analyst),
executes the agent, and returns structured results.
"""
import re
from typing import Any, Dict, Literal, Optional, TypedDict

from agents.specialized_agents import (
    run_cleaning_agent,
    run_rag_agent,
    run_sql_agent,
    run_visualization_agent,
)

AgentTarget = Literal["data_cleaning", "visualization", "sql", "rag", "general_analyst"]


class OrchestratorState(TypedDict, total=False):
    user_request: str
    dataset_csv: Optional[str]
    document_text: Optional[str]
    sqlite_path: Optional[str]
    schema_summary: Optional[str]
    selected_agent: AgentTarget
    reasoning: str
    params: Dict[str, Any]
    reply: str
    artifact: Optional[Dict[str, Any]]


def classify_intent_node(state: OrchestratorState) -> OrchestratorState:
    from agents.provider_bridge import classify

    params = classify(state.get("user_request", ""), state.get("schema_summary") or "")
    if params:
        return {**state, "selected_agent": params["agent"],
                "reasoning": params.get("reasoning", "Selected an analytical tool."),
                "params": params}
    return classify_local_intent(state)


def classify_local_intent(state: OrchestratorState) -> OrchestratorState:
    """Route a short request without network access or loading workspace assets."""
    lower = state.get("user_request", "").lower()
    if re.search(r"\b(clean\w*|deduplicat\w*|duplicates?|missing|nulls?|outliers?|imput\w*)\b", lower):
        agent: AgentTarget = "data_cleaning"
        reason = "Detected data quality / cleaning keywords."
    elif re.search(r"\b(charts?|plots?|graphs?|bar|line|pie|scatter|histograms?|boxplots?)\b", lower):
        agent = "visualization"
        reason = "Detected visualization / chart keywords."
    elif re.search(r"\b(sql|databases?|quer(?:y|ies)|tables?|select|top|customers?)\b", lower):
        agent = "sql"
        reason = "Detected relational SQL query intent."
    elif re.search(r"\b(pdfs?|documents?|summari[sz]e|summary|translate|passages?)\b", lower):
        agent = "rag"
        reason = "Detected document intelligence / RAG intent."
    else:
        agent = "general_analyst"
        reason = "Defaulted to general analytical guidance."

    return {**state, "selected_agent": agent, "reasoning": reason, "params": {}}


def cleaning_node(state: OrchestratorState) -> OrchestratorState:
    csv_text = state.get("dataset_csv")
    if not csv_text:
        return {
            **state,
            "reply": "No CSV dataset provided to Data Cleaning Agent.",
            "artifact": None,
        }
    result = run_cleaning_agent(csv_text)
    return {
        **state,
        "reply": f"Data Cleaning Agent processed {result['before']['rows']} rows -> {result['after']['rows']} cleaned rows.",
        "artifact": {"type": "cleaning", "data": result},
    }


def visualization_node(state: OrchestratorState) -> OrchestratorState:
    csv_text = state.get("dataset_csv")
    params = state.get("params", {})
    if not csv_text:
        return {
            **state,
            "reply": "No CSV dataset provided to Visualization Agent.",
            "artifact": None,
        }
    chart_type = params.get("chart_type", "bar")
    x_axis = params.get("x_axis")
    y_axis = params.get("y_axis")
    if not x_axis or not y_axis:
        header_line = csv_text.strip().splitlines()[0]
        cols = [c.strip() for c in header_line.split(",")]
        x_axis = x_axis or cols[0]
        y_axis = y_axis or (cols[1] if len(cols) > 1 else cols[0])

    output = run_visualization_agent(csv_text, chart_type, x_axis, y_axis)
    return {
        **state,
        "reply": f"Visualization Agent built a {chart_type} chart for {y_axis} by {x_axis}.",
        "artifact": {"type": "chart", "data": output},
    }


def sql_node(state: OrchestratorState) -> OrchestratorState:
    sqlite_path = state.get("sqlite_path")
    sql = state.get("params", {}).get("sql")
    if not sqlite_path or not sql:
        return {
            **state,
            "reply": "SQL Agent requires an active SQLite path and generated SELECT query.",
            "artifact": None,
        }
    result = run_sql_agent(sqlite_path, sql)
    return {
        **state,
        "reply": f"SQL Agent executed read-only query and returned {result['row_count']} row(s).",
        "artifact": {"type": "sql", "data": {"sql": sql, "result": result}},
    }


def rag_node(state: OrchestratorState) -> OrchestratorState:
    doc_text = state.get("document_text")
    if not doc_text:
        return {
            **state,
            "reply": "No document text provided to RAG Agent.",
            "artifact": None,
        }
    rag_res = run_rag_agent(doc_text, state.get("user_request", ""))
    return {
        **state,
        "reply": f"RAG Agent retrieved {len(rag_res['citations'])} relevant passage(s).",
        "artifact": {"type": "rag", "data": rag_res},
    }


def general_node(state: OrchestratorState) -> OrchestratorState:
    return {
        **state,
        "reply": f"Orchestrator classified request ({state.get('reasoning', '')}). Attach a CSV, SQLite DB, or PDF for execution.",
        "artifact": None,
    }


def route_agent(state: OrchestratorState) -> str:
    return state.get("selected_agent", "general_analyst")


def orchestrate_request(payload: OrchestratorState) -> OrchestratorState:
    try:
        from langgraph.graph import END, StateGraph

        graph = StateGraph(OrchestratorState)
        graph.add_node("classify", classify_intent_node)
        graph.add_node("data_cleaning", cleaning_node)
        graph.add_node("visualization", visualization_node)
        graph.add_node("sql", sql_node)
        graph.add_node("rag", rag_node)
        graph.add_node("general_analyst", general_node)

        graph.set_entry_point("classify")
        graph.add_conditional_edges(
            "classify",
            route_agent,
            {
                "data_cleaning": "data_cleaning",
                "visualization": "visualization",
                "sql": "sql",
                "rag": "rag",
                "general_analyst": "general_analyst",
            },
        )
        for node_name in ("data_cleaning", "visualization", "sql", "rag", "general_analyst"):
            graph.add_edge(node_name, END)

        compiled = graph.compile()
        return compiled.invoke(payload)
    except ImportError:
        # Clean deterministic graph runner if langgraph is not installed locally
        state = classify_intent_node(payload)
        target = route_agent(state)
        dispatch = {
            "data_cleaning": cleaning_node,
            "visualization": visualization_node,
            "sql": sql_node,
            "rag": rag_node,
            "general_analyst": general_node,
        }
        return dispatch[target](state)
