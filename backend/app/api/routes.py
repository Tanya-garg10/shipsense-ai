from fastapi import APIRouter, HTTPException
from pydantic import ValidationError

from app.core.config import get_settings
from app.schemas.explain import ExplainRequest, ExplanationOut
from app.services import llm

router = APIRouter(prefix="/api")


@router.get("/health")
def health() -> dict:
    s = get_settings()
    return {
        "status": "ok",
        "llm_configured": s.llm_configured,
        "provider": "groq-compatible" if s.llm_configured else None,
        "model": s.model if s.llm_configured else None,
    }


@router.post("/explain", response_model=ExplanationOut)
async def explain(req: ExplainRequest) -> ExplanationOut:
    """Returns a schema-validated explanation, or an error the frontend turns into the rule-based fallback."""
    try:
        raw = await llm.request_explanation(req, get_settings())
    except llm.LlmUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    try:
        out = ExplanationOut.model_validate(raw)
    except ValidationError as exc:
        raise HTTPException(status_code=502, detail="The AI provider returned output that does not match the explanation schema.") from exc
    allowed = {e.evidence_id for e in req.evidence}
    if any(i not in allowed for i in out.evidence_ids):
        raise HTTPException(status_code=502, detail="The AI provider cited evidence that was not supplied.")
    return out
