import { useEffect, useState, type FormEvent } from 'react';
import { api, type AccessToken } from '../api/client.ts';
import { ConfirmAction } from '../components/ConfirmAction.tsx';
import { messages } from '../copy.ts';
import { notifyCreated } from '../feedback.ts';

const dateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });

/** What goes in claude_desktop_config.json; mcp-remote bridges Claude Desktop to the HTTP endpoint. */
function desktopConfig(token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        potencializador: {
          command: 'npx',
          args: ['-y', 'mcp-remote', `${window.location.origin}/api/mcp`, '--header', 'Authorization:${AUTH_HEADER}'],
          env: { AUTH_HEADER: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}

/** The person's personal access tokens, to read program reports from Claude Desktop. */
export function AccessTokensPage() {
  const [tokens, setTokens] = useState<AccessToken[] | null>(null);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api
      .accessTokens()
      .then((loaded) => current && setTokens(loaded))
      .catch(() => current && setError(messages.requestFailed));
    return () => {
      current = false;
    };
  }, []);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const { token } = await api.createAccessToken(name);
      setCreated(token);
      setName('');
      setTokens(await api.accessTokens());
      notifyCreated('Token creado.');
    } catch {
      setError(messages.requestFailed);
    }
  };

  const revoke = async (tokenId: string) => {
    setError(null);
    try {
      await api.revokeAccessToken(tokenId);
      setTokens(await api.accessTokens());
    } catch {
      setError(messages.requestFailed);
    }
  };

  if (tokens === null) return error ? <p role="alert">{error}</p> : <p>{messages.loading}</p>;

  return (
    <section className="panel wide">
      <h2>Acceso para Claude</h2>
      <p className="muted">
        Un token personal deja que Claude Desktop lea los informes de los programas que lideras o acompañas, con tus
        mismos permisos y sin poder cambiar nada.
      </p>
      {tokens.length === 0 ? (
        <p className="muted">Todavía no tienes tokens.</p>
      ) : (
        <ul className="plain-list">
          {tokens.map((token) => (
            <li key={token.id}>
              <strong>{token.name}</strong>{' '}
              <span className="muted">
                Creado {dateFormat.format(new Date(token.createdAt))} ·{' '}
                {token.lastUsedAt === null ? 'Nunca usado' : `Usado ${dateFormat.format(new Date(token.lastUsedAt))}`}
              </span>{' '}
              <ConfirmAction
                label="Revocar"
                accessibleLabel={`Revocar ${token.name}`}
                prompt="Claude Desktop dejará de leer con este token."
                confirmLabel="Sí, revocar"
                variant="quiet-danger"
                onConfirm={() => revoke(token.id)}
              />
            </li>
          ))}
        </ul>
      )}
      <form className="inline-form" onSubmit={create}>
        <label>
          Nombre del token
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required />
        </label>
        <button type="submit" className="primary">
          Crear token
        </button>
      </form>
      {created !== null && (
        <div>
          <p>
            Copia esta configuración en <code>claude_desktop_config.json</code> y reinicia Claude Desktop. El token no se
            vuelve a mostrar.
          </p>
          <pre aria-label="Configuración para Claude Desktop">{desktopConfig(created)}</pre>
        </div>
      )}
      {error !== null && <p role="alert">{error}</p>}
    </section>
  );
}
