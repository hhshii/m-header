import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ModHeaderApp } from '@/components/mod-header/ModHeaderApp';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ModHeaderApp surface="popup" />
  </StrictMode>,
);
