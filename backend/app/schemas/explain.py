from pydantic import BaseModel, ConfigDict, Field


class EvidenceIn(BaseModel):
    model_config = ConfigDict(extra="ignore")
    evidence_id: str
    source_type: str
    source_id: str
    snippet: str
    line_reference: str | None = None


class ExplainRequest(BaseModel):
    """Mirrors ExplanationPayload in src/intelligence/explanation-engine. Only supplied facts are accepted."""

    model_config = ConfigDict(extra="ignore")
    finding: dict
    decision: dict
    jira_issue: dict | None = None
    pull_request: dict | None = None
    evidence: list[EvidenceIn] = Field(default_factory=list, max_length=40)


class ExplanationOut(BaseModel):
    original_decision: str = Field(min_length=1)
    implementation_evidence: str = Field(min_length=1)
    related_jira_issue: str = Field(min_length=1)
    related_pull_request: str = Field(min_length=1)
    conflict_reasoning: str = Field(min_length=1)
    technical_impact: str = Field(min_length=1)
    recommended_verification: str = Field(min_length=1)
    evidence_ids: list[str]
