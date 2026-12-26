import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './fonts.css'
import './components/DecisionFlow.css'
import './components/FlowDesignMockups.css'
import App from './App.tsx'
import { followTheme } from './lib/theme'

followTheme()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
