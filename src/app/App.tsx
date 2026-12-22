import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './Layout';
import { useWorkspace } from './workspace';
import { ErrorState, Loading } from '../components/ui';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { DecisionsPage } from '../features/decisions/DecisionsPage';
import { LineagePage } from '../features/lineage/LineagePage';
import { DriftPage } from '../features/drift/DriftPage';
import { ImpactReplayPage } from '../features/impact-replay/ImpactReplayPage';
import { EvidencePage } from '../features/evidence/EvidencePage';
import { SettingsPage } from '../features/settings/SettingsPage';

function Gate({ children }: { children: JSX.Element }) {
  const ws = useWorkspace();
  if (ws.status === 'loading' && !ws.snapshot) return <Loading />;
  if (ws.status === 'error') return <ErrorState title="Project data could not be loaded" message={ws.error ?? 'Unknown error.'} onRetry={ws.reload} />;
  return children;
}

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Gate><DashboardPage /></Gate>} />
        <Route path="/decisions" element={<Gate><DecisionsPage /></Gate>} />
        <Route path="/lineage" element={<Gate><LineagePage /></Gate>} />
        <Route path="/drift" element={<Gate><DriftPage /></Gate>} />
        <Route path="/impact" element={<Gate><ImpactReplayPage /></Gate>} />
        <Route path="/evidence" element={<Gate><EvidencePage /></Gate>} />
        <Route path="/settings" element={<Gate><SettingsPage /></Gate>} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}
