// A read-only MCP server for program reports (odd/tasks/program-report-mcp.md, S6): the
// Streamable HTTP transport, stateless, answering every request with one JSON body. Only
// the subset a tools-only server needs: initialize, ping, notifications, tools/list and
// tools/call. Authenticated by a personal access token, never by the session cookie.
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { createAccessTokenStore } from '../identity/access-token-store.ts';
import type { Database } from '../infrastructure/scoped-transaction.ts';
import { listReportablePrograms, readProgramReport } from './program-report-reader.ts';

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'potencializador-de-rol', version: '1.0.0' };

const INSTRUCTIONS =
  'Informes de los programas del Potencializador de rol. Primero usa list_programs y luego get_program_report. ' +
  'Los informes muestran solo el avance de cada participante frente a su propia línea base: nunca hay puntajes ' +
  'absolutos ni rankings, y no se deben ordenar ni comparar personas por avance.';

const TOOLS = [
  {
    name: 'list_programs',
    title: 'Programas con informe',
    description:
      'Lista los programas sobre los que puedes ver un informe: los que lideras (todos sus participantes) y aquellos en los que estás en el panel de algún participante (solo esos participantes).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_program_report',
    title: 'Informe de un programa',
    description:
      'Informe de un programa. Por participante, en orden alfabético: cambio frente a su propia línea base (puntos y porcentaje), ' +
      'distribución de niveles por dimensión y por capacidad observable en la línea base y hoy, y el ciclo actual con sus focos ' +
      '(capacidad, nivel actual, nivel meta) y experimentos (descripción, hipótesis, resultado esperado, estado, resultado). ' +
      'Del grupo: porcentaje promedio de avance frente a las líneas base y distribución de niveles por dimensión y por capacidad. ' +
      'Nunca incluye puntajes absolutos.',
    inputSchema: {
      type: 'object',
      properties: { programId: { type: 'string', description: 'El programId que devuelve list_programs.' } },
      required: ['programId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

const reportArguments = z.object({ programId: z.uuid().toLowerCase() });

type JsonRpcId = string | number;
type Message = { jsonrpc: '2.0'; id?: JsonRpcId | null; method?: string; params?: Record<string, unknown> };

const isMessage = (value: unknown): value is Message =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  (value as { jsonrpc?: unknown }).jsonrpc === '2.0';

const result = (id: JsonRpcId, value: unknown) => ({ jsonrpc: '2.0', id, result: value });
const failure = (id: JsonRpcId | null, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
const text = (value: unknown, isError = false) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

export function registerMcp(api: FastifyInstance, options: { database: Database; publicUrl: URL }): void {
  const tokens = createAccessTokenStore(options.database);
  const db = options.database;

  const callTool = async (personId: string, name: unknown, args: unknown) => {
    if (name === 'list_programs') return text({ programs: await listReportablePrograms(db, personId) });
    if (name === 'get_program_report') {
      const parsed = reportArguments.safeParse(args ?? {});
      if (!parsed.success) return null;
      const report = await readProgramReport(db, personId, parsed.data.programId);
      return report === null ? text('No tienes un informe de ese programa. Usa list_programs para ver los tuyos.', true) : text(report);
    }
    return undefined;
  };

  const notAllowed = (_request: unknown, reply: FastifyReply) =>
    reply.code(405).header('allow', 'POST').send({ error: 'method_not_allowed' });
  api.get('/mcp', notAllowed);
  api.delete('/mcp', notAllowed);

  api.post('/mcp', async (request, reply) => {
    // Against DNS rebinding: a browser page of another site never talks to this server.
    const origin = request.headers.origin;
    if (origin !== undefined && origin !== options.publicUrl.origin) {
      return reply.code(403).send({ error: 'forbidden_origin' });
    }
    // The scheme name is case-insensitive (RFC 7235).
    const [scheme, credentials] = (request.headers.authorization ?? '').trim().split(/\s+/, 2);
    const token = scheme?.toLowerCase() === 'bearer' ? (credentials ?? '') : '';
    let personId: string | null = null;
    try {
      personId = token === '' ? null : await tokens.findPerson(token);
    } catch (error) {
      request.log.error(error, 'access token lookup failed');
      return reply.code(503).send({ error: 'unavailable' });
    }
    if (personId === null) {
      return reply.code(401).header('www-authenticate', 'Bearer realm="potencializador"').send({ error: 'invalid_token' });
    }

    const message = request.body;
    if (!isMessage(message)) return reply.code(400).send(failure(null, -32600, 'Invalid Request'));
    // Notifications and responses get no answer.
    if (message.method === undefined || message.id === undefined || message.id === null) return reply.code(202).send();
    const id = message.id;

    switch (message.method) {
      case 'initialize': {
        const requested = message.params?.protocolVersion;
        const protocolVersion =
          typeof requested === 'string' && SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
        return result(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case 'ping':
        return result(id, {});
      case 'tools/list':
        return result(id, { tools: TOOLS });
      case 'tools/call': {
        try {
          const answer = await callTool(personId, message.params?.name, message.params?.arguments);
          if (answer === undefined) return failure(id, -32602, `Unknown tool: ${String(message.params?.name)}`);
          if (answer === null) return failure(id, -32602, 'Invalid arguments');
          return result(id, answer);
        } catch (error) {
          request.log.error(error, 'mcp tool failed');
          return result(id, text('No se pudo leer el informe. Intenta de nuevo.', true));
        }
      }
      default:
        return failure(id, -32601, `Method not found: ${message.method}`);
    }
  });
}
