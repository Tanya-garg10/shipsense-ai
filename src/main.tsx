import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '@xyflow/react/dist/style.css';
import './styles/index.css';
import { App } from './app/App';
import { WorkspaceProvider } from './app/workspace';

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
