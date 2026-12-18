// src/client/main.tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch } from 'wouter';
import ErrorBoundary from './components/ErrorBoundary';
import Footer from './components/Footer';
import { ThemeProvider } from './components/ThemeProvider';
import AdminPage from './pages/AdminPage';
import HomePage from './pages/HomePage';
import './index.css';

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <div className="min-h-screen flex flex-col">
          <Switch>
            <Route path="/" component={HomePage} />
            <Route path="/admin" component={AdminPage} />
            <Route>{() => <HomePage />}</Route>
          </Switch>
          <Footer />
        </div>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
