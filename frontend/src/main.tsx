import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { SmartLabProvider } from './store/useSmartLabStore'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SmartLabProvider>
      <App />
    </SmartLabProvider>
  </StrictMode>,
)
