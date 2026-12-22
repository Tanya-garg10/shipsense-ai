import { useCallback, useEffect, useState } from 'react';
import { useWorkspace } from '../../app/workspace';
import { Badge, Card, CardHeader, PageHeader } from '../../components/ui';
import type { ConnectionStatus } from '../../types/schemas';

const parseRepos = (text: string) => [...new Set(text.split(/[\s,]+/).map((r) => r.trim()).filter(Boolean))];

function Row({ label, ok, message }: { label: string; ok: boolean; message: string }) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
      <span className="w-28 font-medium">{label}</span>
      <Badge tone={ok ? 'green' : 'red'}>{ok ? 'Working' : 'Not working'}</Badge>
      <span className="text-ink-muted">{message}</span>
    </li>
  );
}

export function SettingsPage() {
  const ws = useWorkspace();
  const { provider } = ws;
  const live = !!provider.loadConnectionStatus;

  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [checking, setChecking] = useState(live);
  const [warnings, setWarnings] = useState<string[] | null>(null);

  const [workspaceSlug, setWorkspaceSlug] = useState('');
  const [repos, setRepos] = useState('');
  const [saving, setSaving] = useState(false);
  const [formMessage, setFormMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [connecting, setConnecting] = useState(false);

  const check = useCallback(async () => {
    if (!provider.loadConnectionStatus) return;
    setChecking(true);
    setStatusError(null);
    try {
      setStatus(await provider.loadConnectionStatus());
    } catch (e) {
      setStatusError(e instanceof Error ? e.message : 'Could not check connections.');
    } finally {
      setChecking(false);
    }
  }, [provider]);

  useEffect(() => {
    void check();
    provider.loadSettings?.().then(
      (s) => {
        setWorkspaceSlug(s.bitbucket.workspace);
        setRepos(s.bitbucket.repositories.join('\n'));
      },
      () => undefined, // the status check reports connectivity problems; the form just stays empty
    );
  }, [check, provider]);

  useEffect(() => {
    let live2 = true;
    provider.loadWarnings?.(ws.projectId).then((w) => live2 && setWarnings(w), () => live2 && setWarnings(null));
    return () => {
      live2 = false;
    };
  }, [provider, ws.projectId]);

  const save = async () => {
    if (!provider.saveSettings) return;
    setSaving(true);
    setFormMessage(null);
    try {
      const saved = await provider.saveSettings({ bitbucket: { workspace: workspaceSlug.trim(), repositories: parseRepos(repos) } });
      setWorkspaceSlug(saved.bitbucket.workspace);
      setRepos(saved.bitbucket.repositories.join('\n'));
      setFormMessage({ kind: 'ok', text: 'Settings saved. Reload the project to fetch pull requests with the new settings.' });
      ws.logActivity('Bitbucket settings saved');
      void check();
    } catch (e) {
      setFormMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Could not save settings.' });
    } finally {
      setSaving(false);
    }
  };

  const connect = async () => {
    if (!provider.connectBitbucket) return;
    setConnecting(true);
    setFormMessage(null);
    try {
      await provider.connectBitbucket();
      void check();
    } catch (e) {
      setFormMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Could not start the Bitbucket connection.' });
    } finally {
      setConnecting(false);
    }
  };

  const canEdit = !!status?.isAdmin;
  const problems = [...(warnings ?? []), ...ws.integrityProblems.map((p) => `Data check: ${p}`)];

  return (
    <>
      <PageHeader title="Settings" subtitle="Connection status, permissions and integration configuration. Secrets are never shown here." />
      <div className="space-y-4">
        <Card>
          <CardHeader title="Data source" />
          <div className="space-y-1 p-4 text-[13px]">
            {live ? (
              <p><Badge tone="green">Live Atlassian data</Badge> <span className="ml-2 text-ink-muted">Read from Jira, Confluence and Bitbucket as the signed-in user.</span></p>
            ) : (
              <p><Badge tone="indigo">Simulated data</Badge> <span className="ml-2 text-ink-muted">Bundled demonstration data. No Atlassian connection is used and nothing here is real.</span></p>
            )}
          </div>
        </Card>

        {live && (
          <Card>
            <CardHeader title="Atlassian connections and permissions" right={<button onClick={() => void check()} disabled={checking} className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5 disabled:opacity-40">{checking ? 'Checking' : 'Re-check'}</button>} />
            {statusError && <p role="alert" className="p-4 text-xs text-[#ff9b9b]">{statusError}</p>}
            {!status && !statusError && <p className="p-4 text-xs text-ink-muted">Checking connections.</p>}
            {status && (
              <ul className="divide-y divide-line" aria-label="Connections">
                <Row label="Jira" ok={status.jira.ok} message={status.jira.message} />
                <Row label="Confluence" ok={status.confluence.ok} message={status.confluence.message} />
                <Row label="Bitbucket" ok={status.bitbucket.connected && status.bitbucket.configured} message={status.bitbucket.message} />
                <li className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
                  <span className="w-28 font-medium">Your role</span>
                  <Badge tone={status.isAdmin ? 'green' : 'slate'}>{status.isAdmin ? 'Jira administrator' : 'Not an administrator'}</Badge>
                  <span className="text-ink-muted">{status.isAdmin ? 'You can change integration settings.' : 'Only Jira administrators can change integration settings.'}</span>
                </li>
              </ul>
            )}
          </Card>
        )}

        {live && provider.saveSettings && (
          <Card>
            <CardHeader title="Bitbucket" hint="Where ShipSense AI looks for pull requests. Each user connects their own Bitbucket account." />
            <div className="space-y-3 p-4">
              <label className="block text-xs text-ink-muted">
                Workspace slug
                <input value={workspaceSlug} onChange={(e) => setWorkspaceSlug(e.target.value)} disabled={!canEdit} placeholder="my-workspace" className="mt-1 block w-full max-w-sm rounded-md border border-line bg-base p-2 text-[13px] text-ink disabled:opacity-60" />
              </label>
              <label className="block text-xs text-ink-muted">
                Repository slugs (up to 5, separated by commas or new lines)
                <textarea value={repos} onChange={(e) => setRepos(e.target.value)} disabled={!canEdit} rows={3} placeholder="payments-service" className="mt-1 block w-full max-w-sm rounded-md border border-line bg-base p-2 font-mono text-[13px] text-ink disabled:opacity-60" />
              </label>
              {!canEdit && status && <p className="text-xs text-ink-muted">These fields are read-only because you are not a Jira administrator.</p>}
              <div className="flex flex-wrap gap-2">
                <button onClick={() => void save()} disabled={!canEdit || saving} className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-40">{saving ? 'Saving' : 'Save settings'}</button>
                <button onClick={() => void connect()} disabled={connecting || status?.bitbucket.connected === true} className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40">{status?.bitbucket.connected ? 'Bitbucket connected' : connecting ? 'Connecting' : 'Connect my Bitbucket account'}</button>
              </div>
              {formMessage && <p role={formMessage.kind === 'error' ? 'alert' : 'status'} className={formMessage.kind === 'error' ? 'text-xs text-[#ff9b9b]' : 'text-xs text-[#7ee8be]'}>{formMessage.text}</p>}
            </div>
          </Card>
        )}

        <Card>
          <CardHeader title="AI provider" />
          <div className="space-y-1 p-4 text-[13px]">
            {ws.llm.available ? (
              <p><Badge tone="green">Configured</Badge> <span className="ml-2 text-ink-muted">{ws.llm.provider} ({ws.llm.model}). The key lives only in the backend environment.</span></p>
            ) : (
              <p><Badge tone="slate">Not configured</Badge> <span className="ml-2 text-ink-muted">Explanations use rules over the supplied evidence. AI is optional and never required for a finding. {live ? 'To enable it, set the LLM_API_KEY Forge variable (see README).' : 'To enable it locally, set GROQ_API_KEY in backend/.env.'}</span></p>
            )}
            {ws.llm.available && live && <p className="text-xs text-ink-faint">When you generate an AI explanation, the finding&apos;s decision text, Jira issue text, pull request text and cited code lines are sent to {ws.llm.provider}. Nothing is sent otherwise.</p>}
          </div>
        </Card>

        <Card>
          <CardHeader title="Data diagnostics" hint="Links or pages that were skipped or could not be read. Nothing listed here is guessed." />
          <div className="p-4 text-[13px]">
            {problems.length === 0 ? (
              <p className="text-ink-muted">{live && warnings === null ? 'Diagnostics are not available.' : 'No problems found.'}</p>
            ) : (
              <ul className="list-disc space-y-1 pl-5" aria-label="Diagnostics">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
