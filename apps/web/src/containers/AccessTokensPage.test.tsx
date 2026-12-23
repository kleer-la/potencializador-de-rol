// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBackend, json } from '../test-support/fake-backend.ts';
import { AccessTokensPage } from './AccessTokensPage.tsx';

const desktop = { id: 'token-1', name: 'Claude Desktop', createdAt: '2026-12-20T10:00:00Z', lastUsedAt: null };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AccessTokensPage', () => {
  it('lists the person tokens with when they were last used', async () => {
    fakeBackend({
      'GET /api/access-tokens': () =>
        json({ tokens: [desktop, { ...desktop, id: 'token-2', name: 'Portátil', lastUsedAt: '2026-12-22T09:00:00Z' }] }),
    });

    render(<AccessTokensPage />);

    const rows = await screen.findAllByRole('listitem');
    expect(rows.map((row) => within(row).getByText(/Claude Desktop|Portátil/).textContent)).toEqual([
      'Claude Desktop',
      'Portátil',
    ]);
    expect(within(rows[0]!).getByText(/Nunca usado/)).toBeTruthy();
  });

  it('creates a token and shows its value once, inside the Claude Desktop configuration', async () => {
    const calls = fakeBackend({
      'GET /api/access-tokens': () => json({ tokens: [] }),
      'POST /api/access-tokens': () => json({ ...desktop, token: 'pdr_secret' }, 201),
    });
    render(<AccessTokensPage />);

    await userEvent.type(await screen.findByLabelText('Nombre del token'), 'Claude Desktop');
    await userEvent.click(screen.getByRole('button', { name: 'Crear token' }));

    expect(calls.find((call) => call.route === 'POST /api/access-tokens')?.body).toEqual({ name: 'Claude Desktop' });
    const shown = await screen.findByLabelText('Configuración para Claude Desktop');
    expect(shown.textContent).toContain('Bearer pdr_secret');
    expect(shown.textContent).toContain('/api/mcp');
    expect(screen.getByText(/no se vuelve a mostrar/)).toBeTruthy();
  });

  it('revokes a token after confirming', async () => {
    let tokens = [desktop];
    const calls = fakeBackend({
      'GET /api/access-tokens': () => json({ tokens }),
      'DELETE /api/access-tokens/token-1': () => {
        tokens = [];
        return { status: 204 };
      },
    });
    render(<AccessTokensPage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Revocar Claude Desktop' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sí, revocar' }));

    expect(calls.map((call) => call.route)).toContain('DELETE /api/access-tokens/token-1');
    expect(await screen.findByText('Todavía no tienes tokens.')).toBeTruthy();
  });
});
