import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import './styles.css';
import { ToastProvider, DriverLayout } from './components/ui.jsx';
import Home from './pages/driver/Home.jsx';
import Book from './pages/driver/Book.jsx';
import BookingPage from './pages/driver/BookingPage.jsx';
import Find from './pages/driver/Find.jsx';
import Kiosk from './pages/kiosk/Kiosk.jsx';
import Admin from './pages/admin/Admin.jsx';

function NotFound() {
  return (
    <DriverLayout>
      <div className="card center-empty">
        <b style={{ color: 'var(--text)', fontSize: 18 }}>Page not found</b>
        <Link to="/" className="btn btn-primary">Go to parking slots</Link>
      </div>
    </DriverLayout>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/book" element={<Book />} />
          <Route path="/booking/:id" element={<BookingPage />} />
          <Route path="/find" element={<Find />} />
          <Route path="/kiosk" element={<Kiosk />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>
);
