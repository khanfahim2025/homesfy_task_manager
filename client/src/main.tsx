import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import { ApiError } from './api/client';
import { ThemeProvider } from './context/ThemeContext';
import App from './App';
import './index.css';

/** Waits before each automatic retry of a failed load: ~1s, ~3s, ~8s (with jitter). */
const RETRY_DELAYS_MS = [1_000, 3_000, 8_000];

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Retry loads that failed for a passing reason (server hiccup, network, rate
      // limit), not ones the server refused (signed out, no access, not found).
      retry: (failureCount, error) => {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) {
          return false;
        }
        return failureCount < RETRY_DELAYS_MS.length;
      },
      retryDelay: (attempt) => RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] * (0.75 + Math.random() * 0.5),
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>
);
