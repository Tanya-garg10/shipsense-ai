import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './helpers';
import { createMockProvider, type AtlassianDataProvider } from '../../src/services/dataProvider';
import type { ConnectionStatus, IntegrationSettings } from '../../src/types/schemas';

const okStatus = (over: Partial<ConnectionStatus> = {}): ConnectionStatus => ({
  jira: { ok: true, message: 'Connected as Ada.' },
  confluence: { ok: true, message: 'Connected. Confluence pages are readable.' },
  bitbucket: { connected: true, configured: true, accountName: 'dev@acme.com', workspace: 'acme', repositories: ['pay'], message: 'Connected as dev@acme.com.' },
  isAdmin: true,
  ...over,
});

function liveProvider(over: Partial<AtlassianDataProvider> = {}): AtlassianDataProvider {
  let settings: IntegrationSettings = { bitbucket: { workspace: 'acme', repositories: ['pay'] } };
  return {
    ...createMockProvider(),
    loadConnectionStatus: async () => okStatus(),
    loadSettings: async () => settings,
    saveSettings: async (s) => ((settings = s), s),
    connectBitbucket: async () => undefined,
    loadWarnings: async () => ['AUTH-3 references D-999, which is not a decision page ShipSense can read; link ignored.'],
    ...over,
  };
}

describe('settings page', () => {
  it('for simulated data says there is no Atlassian connection and shows no connection checks', async () => {
    renderApp('/settings');
    expect(await screen.findByText(/No Atlassian connection is used/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Connections')).not.toBeInTheDocument();
    expect(screen.queryByText('Bitbucket', { selector: 'h2, h3' })).not.toBeInTheDocument();
    expect(screen.getByText('Not configured')).toBeInTheDocument(); // AI provider, no backend in tests
  });

  it('shows real connection results, the admin role, saved settings and diagnostics', async () => {
    renderApp('/settings', { provider: liveProvider() });
    const list = await screen.findByLabelText('Connections');
    expect(within(list).getByText('Connected as Ada.')).toBeInTheDocument();
    expect(within(list).getAllByText('Working')).toHaveLength(3);
    expect(within(list).getByText('Jira administrator')).toBeInTheDocument();
    expect(await screen.findByDisplayValue('acme')).toBeEnabled();
    expect(screen.getByLabelText('Diagnostics')).toHaveTextContent('D-999');
  });

  it('reports failing integrations as not working with the reason', async () => {
    const status = okStatus({ jira: { ok: false, message: 'Access denied (403). The app is not installed or you lack permission.' }, bitbucket: { connected: false, configured: true, accountName: null, workspace: 'acme', repositories: ['pay'], message: 'Not connected. Connect your Bitbucket account.' } });
    renderApp('/settings', { provider: liveProvider({ loadConnectionStatus: async () => status }) });
    const list = await screen.findByLabelText('Connections');
    expect(within(list).getAllByText('Not working')).toHaveLength(2);
    expect(within(list).getByText(/Access denied \(403\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect my Bitbucket account' })).toBeEnabled();
  });

  it('makes the form read-only for non-admins', async () => {
    renderApp('/settings', { provider: liveProvider({ loadConnectionStatus: async () => okStatus({ isAdmin: false }) }) });
    expect(await screen.findByText(/read-only because you are not a Jira administrator/)).toBeInTheDocument();
    expect(screen.getByDisplayValue('acme')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  });

  it('saves normalized settings and shows server-side rejection', async () => {
    const save = vi.fn(async (s: IntegrationSettings) => s);
    const { unmount } = renderApp('/settings', { provider: liveProvider({ saveSettings: save }) });
    const repos = await screen.findByDisplayValue('pay');
    await userEvent.clear(repos);
    await userEvent.type(repos, 'pay, web  pay');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(save).toHaveBeenCalledWith({ bitbucket: { workspace: 'acme', repositories: ['pay', 'web'] } });
    expect(await screen.findByRole('status')).toHaveTextContent('Settings saved');
    unmount();

    renderApp('/settings', { provider: liveProvider({ saveSettings: async () => { throw new Error('Invalid repository slug "x?y".'); } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Save settings' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid repository slug');
  });

  it('shows connection errors and connect failures instead of hiding them', async () => {
    const { unmount } = renderApp('/settings', { provider: liveProvider({ loadConnectionStatus: async () => { throw new Error('resolver timed out'); } }) });
    expect(await screen.findByText('resolver timed out')).toBeInTheDocument();
    unmount();

    renderApp('/settings', { provider: liveProvider({ loadConnectionStatus: async () => okStatus({ bitbucket: { connected: false, configured: true, accountName: null, workspace: 'acme', repositories: ['pay'], message: 'Not connected.' } }), connectBitbucket: async () => { throw new Error('consent was cancelled'); } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Connect my Bitbucket account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('consent was cancelled');
  });
});
