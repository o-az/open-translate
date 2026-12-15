import React from 'react'
import ReactDOM from 'react-dom/client'

import '#assets/ui.css'
import App from '#entrypoints/options/App.tsx'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
