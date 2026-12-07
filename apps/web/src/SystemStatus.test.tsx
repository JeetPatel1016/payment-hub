import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SystemStatus } from './SystemStatus';

function renderWithQuery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SystemStatus />
    </QueryClientProvider>,
  );
}

function mockFetch(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SystemStatus', () => {
  it('shows each dependency, including one that is down (HTTP 503)', async () => {
    mockFetch(503, {
      status: 'error',
      details: { database: { status: 'up' }, redis: { status: 'down', message: 'timeout' } },
    });

    renderWithQuery();

    const redis = await screen.findByText('redis');
    expect(within(redis.parentElement!).getByText('down')).toBeTruthy();
    const database = screen.getByText('database');
    expect(within(database.parentElement!).getByText('up')).toBeTruthy();
  });

  it('reports the API as unreachable when the body is not a health response', async () => {
    mockFetch(502, '<html>Bad Gateway</html>');

    renderWithQuery();

    expect((await screen.findByRole('alert')).textContent).toBe('API unreachable (HTTP 502)');
  });
});
