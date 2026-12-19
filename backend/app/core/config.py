import os
from dataclasses import dataclass

from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    api_key: str
    base_url: str
    model: str
    timeout: float
    allowed_origins: list[str]

    @property
    def llm_configured(self) -> bool:
        return bool(self.api_key)


def get_settings() -> Settings:
    """Read on every call so tests and restarts pick up environment changes."""
    return Settings(
        api_key=os.getenv("GROQ_API_KEY", "").strip(),
        base_url=os.getenv("LLM_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/"),
        model=os.getenv("LLM_MODEL", "llama-3.3-70b-versatile"),
        timeout=float(os.getenv("LLM_TIMEOUT_SECONDS", "30")),
        allowed_origins=[o.strip() for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173").split(",") if o.strip()],
    )
