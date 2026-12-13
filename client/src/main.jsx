import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import './styles.css';

// Placeholder pages. Real pages are built in Phase 4.
function Placeholder({ title }) {
  return (
    <main className="page">
      <h1>{title}</h1>
      <p>Coming in Phase 4.</p>
    </main>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Placeholder title="Smart Car Parking - Driver" />} />
        <Route path="/kiosk" element={<Placeholder title="Gate Kiosk" />} />
        <Route path="/admin" element={<Placeholder title="Admin Dashboard" />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
);
