import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { App } from '../../src/app/App';
import { WorkspaceProvider } from '../../src/app/workspace';
import { createMockProvider, type AtlassianDataProvider } from '../../src/services/dataProvider';

export function renderApp(path = '/dashboard', opts: { provider?: AtlassianDataProvider; projectId?: string } = {}) {
  // No backend in tests: the LLM status call fails and the app falls back to rule-based explanations.
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceProvider provider={opts.provider ?? createMockProvider()} initialProjectId={opts.projectId}>
        <App />
      </WorkspaceProvider>
    </MemoryRouter>,
  );
}
