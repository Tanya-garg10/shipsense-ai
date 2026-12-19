import json

import httpx

from app.core.config import Settings
from app.schemas.explain import ExplainRequest

SYSTEM_PROMPT = """You explain possible drift between an engineering decision and its implementation.
Rules:
- Use ONLY the facts in the JSON the user sends. Never invent Jira issues, pull requests, code, file names or evidence.
- Cite evidence only by evidence_id values present in the input.
- If the evidence is weak, say so. Do not upgrade the classification given in the finding.
- Reply with one JSON object and nothing else, with exactly these string keys:
  original_decision, implementation_evidence, related_jira_issue, related_pull_request,
  conflict_reasoning, technical_impact, recommended_verification
  and the array key evidence_ids (subset of the supplied evidence_ids)."""


class LlmUnavailable(Exception):
    pass


async def request_explanation(req: ExplainRequest, settings: Settings, client: httpx.AsyncClient | None = None) -> dict:
    if not settings.llm_configured:
        raise LlmUnavailable("No LLM provider is configured. Set GROQ_API_KEY in backend/.env.")
    body = {
        "model": settings.model,
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": json.dumps(req.model_dump(), ensure_ascii=False)},
        ],
    }
    headers = {"Authorization": f"Bearer {settings.api_key}", "Content-Type": "application/json"}
    owns = client is None
    client = client or httpx.AsyncClient(timeout=settings.timeout)
    try:
        res = await client.post(f"{settings.base_url}/chat/completions", json=body, headers=headers)
        res.raise_for_status()
        content = res.json()["choices"][0]["message"]["content"]
        return json.loads(content)
    except (httpx.HTTPError, KeyError, IndexError, json.JSONDecodeError) as exc:
        raise LlmUnavailable(f"The AI provider call failed: {type(exc).__name__}") from exc
    finally:
        if owns:
            await client.aclose()
