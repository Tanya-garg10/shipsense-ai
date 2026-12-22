import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './helpers';
import { createForgeProvider, createMockProvider, type AtlassianDataProvider } from '../../src/services/dataProvider';
import { buildFallbackExplanation, type ExplanationPayload } from '../../src/intelligence/explanation-engine';

const URL = `/drift?finding=${encodeURIComponent('DF-D-101@v1-PAY-103-PR-2203')}`;
const status = (available: boolean) => ({ available, provider: 'api.groq.com', model: 'llama-3.3-70b-versatile' });

const withLlm = (over: Partial<AtlassianDataProvider>): AtlassianDataProvider => ({ ...createMockProvider(), loadLlmStatus: async () => status(true), ...over });

describe('AI explanations through the provider (Forge backend)', () => {
  it('uses the provider, accepts a grounded explanation and labels it as AI', async () => {
    const request = vi.fn(async (p: ExplanationPayload) => ({ ...buildFallbackExplanation(p), conflict_reasoning: 'Grounded model text about the cited line.' }));
    renderApp(URL, { provider: withLlm({ requestExplanation: request }) });
    const button = await screen.findByRole('button', { name: /Generate AI explanation/ });
    await vi.waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByText('Grounded model text about the cited line.')).toBeInTheDocument();
    expect(screen.getByText('AI, grounded in supplied evidence')).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].evidence.length).toBeGreaterThan(0);
  });

  it('discards output that invents identifiers and shows the rule-based explanation with the reason', async () => {
    const request = async (p: ExplanationPayload) => ({ ...buildFallbackExplanation(p), conflict_reasoning: 'Also see PAY-999 which is broken.' });
    renderApp(URL, { provider: withLlm({ requestExplanation: request }) });
    const button = await screen.findByRole('button', { name: /Generate AI explanation/ });
    await vi.waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByText(/AI output was not used: Model referenced identifiers that were not supplied: PAY-999/)).toBeInTheDocument();
    expect(screen.queryByText(/Also see PAY-999/)).not.toBeInTheDocument();
    expect(screen.getByText('Rule-based')).toBeInTheDocument();
  });

  it('falls back when the backend call fails', async () => {
    renderApp(URL, { provider: withLlm({ requestExplanation: async () => { throw new Error('The AI provider call failed (status 401).'); } }) });
    const button = await screen.findByRole('button', { name: /Generate AI explanation/ });
    await vi.waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByText(/The AI provider call failed \(status 401\)/)).toBeInTheDocument();
  });

  it('disables the button and names the Forge variable when no key is configured', async () => {
    renderApp(URL, { provider: withLlm({ loadLlmStatus: async () => ({ available: false, provider: null, model: null }) }) });
    const button = await screen.findByRole('button', { name: /Generate AI explanation/ });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', expect.stringContaining('LLM_API_KEY'));
  });
});

describe('forge provider AI calls', () => {
  it('calls the resolvers and validates the status', async () => {
    const sent: unknown[] = [];
    const provider = createForgeProvider(async (fn, payload) => {
      sent.push([fn, payload]);
      return fn === 'shipsense.getLlmStatus' ? status(true) : { any: 'thing' };
    });
    expect(await provider.loadLlmStatus!()).toEqual(status(true));
    await provider.requestExplanation!({ finding: {} } as unknown as ExplanationPayload);
    expect(sent[1]).toEqual(['shipsense.explainFinding', { payload: { finding: {} } }]);
    await expect(createForgeProvider(async () => ({ available: 'yes' })).loadLlmStatus!()).rejects.toThrow(/shipsense.getLlmStatus/);
  });
});
