import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import llm

client = TestClient(app)

PAYLOAD = {
    "finding": {"finding_id": "F-1", "classification": "potential_drift"},
    "decision": {"decision_id": "D-101", "version": 1, "statement": "Use V2", "requirement": None},
    "jira_issue": {"key": "PAY-103", "summary": "Retry", "status": "In Progress", "description": "d"},
    "pull_request": {"pr_id": "PR-2203", "title": "t", "status": "open", "repository": "r"},
    "evidence": [{"evidence_id": "EV-1", "source_type": "bitbucket", "source_id": "PR-2203", "snippet": "LegacyAuthClient", "line_reference": "a.ts:2 (added)"}],
}
GOOD = {k: "x" for k in ["original_decision", "implementation_evidence", "related_jira_issue", "related_pull_request", "conflict_reasoning", "technical_impact", "recommended_verification"]} | {"evidence_ids": ["EV-1"]}


def test_health_without_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    body = client.get("/api/health").json()
    assert body["llm_configured"] is False and body["provider"] is None


def test_explain_without_key_returns_503(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    r = client.post("/api/explain", json=PAYLOAD)
    assert r.status_code == 503
    assert "GROQ_API_KEY" in r.json()["detail"]


def test_explain_returns_validated_output(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "test-key")

    async def fake(req, settings, client=None):
        return GOOD

    monkeypatch.setattr(llm, "request_explanation", fake)
    r = client.post("/api/explain", json=PAYLOAD)
    assert r.status_code == 200 and r.json()["evidence_ids"] == ["EV-1"]


def test_explain_rejects_invalid_schema_and_invented_evidence(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "test-key")

    async def bad_schema(req, settings, client=None):
        return {"oops": 1}

    monkeypatch.setattr(llm, "request_explanation", bad_schema)
    assert client.post("/api/explain", json=PAYLOAD).status_code == 502

    async def invented(req, settings, client=None):
        return GOOD | {"evidence_ids": ["EV-FAKE"]}

    monkeypatch.setattr(llm, "request_explanation", invented)
    r = client.post("/api/explain", json=PAYLOAD)
    assert r.status_code == 502 and "not supplied" in r.json()["detail"]


@pytest.mark.asyncio
async def test_provider_error_becomes_unavailable(monkeypatch):
    from app.core.config import get_settings
    from app.schemas.explain import ExplainRequest

    monkeypatch.setenv("GROQ_API_KEY", "k")
    transport = httpx.MockTransport(lambda request: httpx.Response(500, json={}))
    async with httpx.AsyncClient(transport=transport) as c:
        with pytest.raises(llm.LlmUnavailable):
            await llm.request_explanation(ExplainRequest(**PAYLOAD), get_settings(), c)
