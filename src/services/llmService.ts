import type { ExplanationPayload } from '../intelligence/explanation-engine';

/**
 * Talks to the FastAPI backend. The Groq-compatible API key lives only in the backend
 * environment, never in browser code. If the backend or key is missing, the app keeps
 * working with rule-based explanations.
 */
const base = () => ((import.meta as any).env?.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export interface LlmStatus {
  available: boolean;
  provider: string | null;
  model: string | null;
}

export async function fetchLlmStatus(fetchImpl: typeof fetch = fetch): Promise<LlmStatus> {
  try {
    const res = await fetchImpl(`${base()}/api/health`);
    if (!res.ok) throw new Error(String(res.status));
    const body = await res.json();
    return { available: !!body.llm_configured, provider: body.provider ?? null, model: body.model ?? null };
  } catch {
    return { available: false, provider: null, model: null };
  }
}

export async function requestLlmExplanation(payload: ExplanationPayload, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const res = await fetchImpl(`${base()}/api/explain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail?.detail ?? `AI service responded with ${res.status}`);
  }
  return res.json();
}
