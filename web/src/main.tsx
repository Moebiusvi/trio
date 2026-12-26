import '@fontsource/line-seed-jp/latin-100.css';
import '@fontsource/line-seed-jp/latin-ext-100.css';
import '@fontsource/line-seed-jp/400.css';
import '@fontsource/line-seed-jp/700.css';
import '@fontsource/line-seed-jp/latin-800.css';
import '@fontsource/line-seed-jp/latin-ext-800.css';
import './styles/app.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, ScrollRestoration } from 'react-router';
import { App } from './App';

const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
});
const router = createBrowserRouter([
  {
    path: '*',
    element: (
      <>
        <App />
        <ScrollRestoration />
      </>
    ),
  },
]);

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
