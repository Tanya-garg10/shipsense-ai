import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '@xyflow/react/dist/style.css';
import './styles/index.css';
import { App } from './app/App';
import { WorkspaceProvider } from './app/workspace';
import { createForgeProvider, registerProvider } from './services/dataProvider';

function render() {
  // HashRouter keeps routing working inside a Forge Custom UI iframe and on static hosting.
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <HashRouter>
        <WorkspaceProvider>
          <App />
        </WorkspaceProvider>
      </HashRouter>
    </React.StrictMode>,
  );
}

// Inside Jira (VITE_DATA_SOURCE=forge) all data comes from the Forge resolvers via @forge/bridge.
// The bridge only works in a Forge iframe, so it is loaded lazily and never touched in mock mode.
async function start() {
  if (import.meta.env.VITE_DATA_SOURCE === 'forge') {
    const { invoke } = await import('@forge/bridge');
    registerProvider(createForgeProvider(invoke));
  }
  render();
}

void start();
