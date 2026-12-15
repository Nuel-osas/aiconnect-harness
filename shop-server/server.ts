// The shop's MCP server over Streamable HTTP, stateless, as TensorPass's example bookshop serves its tools
// (examples/web-components/server.mjs at 3ffa613). It listens on 127.0.0.1 only and refuses any Host header but its
// own address, so a page in a browser cannot reach it through DNS rebinding (tensorpass/aiconnect#513). Each request
// names its trial in the `x-trial-id` header, which the harness's McpToolSource `fetch` adds; a request without an
// open trial is refused, so no call ever lands in the wrong trial's state.

import { createServer } from 'node:http';
import type { IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { TOOLS } from './shop.ts';
import type { Shop } from './shop.ts';

export const TRIAL_HEADER = 'x-trial-id';
export const MCP_PATH = '/mcp';

export interface ShopServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

function mcpServer(shop: Shop, trialId: string): Server {
  const server = new Server({ name: 'harness-shop', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.map((tool) => ({ ...tool })) }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const args = params.arguments ?? {};
    const { isError, text } = shop.call(trialId, params.name, args);
    return isError ? { isError: true, content: [{ type: 'text', text }] } : { content: [{ type: 'text', text }] };
  });
  return server;
}

function refuse(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: message }));
}

async function handle(shop: Shop, allowedHosts: Set<string>, request: IncomingMessage, response: ServerResponse) {
  if (!allowedHosts.has(request.headers.host ?? '')) {
    refuse(response, 403, 'This server answers only on its own local address.');
    return;
  }
  if (request.headers.origin !== undefined) {
    refuse(response, 403, 'This server takes no requests from web pages.');
    return;
  }
  const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (pathname !== MCP_PATH) {
    refuse(response, 404, 'Not found.');
    return;
  }
  const trialId = request.headers[TRIAL_HEADER];
  if (typeof trialId !== 'string' || !shop.has(trialId)) {
    refuse(response, 400, `Every request needs the ${TRIAL_HEADER} header of an open trial.`);
    return;
  }
  const server = mcpServer(shop, trialId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  response.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(request, response);
}

// Starts the server on 127.0.0.1. Port 0 picks a free port, as the tests do.
export function startShopServer(shop: Shop, port = 7801): Promise<ShopServer> {
  return new Promise((resolve, reject) => {
    let allowedHosts = new Set<string>();
    const http: HttpServer = createServer((request, response) => {
      handle(shop, allowedHosts, request, response).catch((error: unknown) => {
        console.error(error);
        if (!response.headersSent) {
          response.writeHead(500).end();
        }
      });
    });
    http.once('error', reject);
    http.listen(port, '127.0.0.1', () => {
      const bound = (http.address() as AddressInfo).port;
      allowedHosts = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`]);
      resolve({
        url: `http://127.0.0.1:${bound}${MCP_PATH}`,
        port: bound,
        close: () => new Promise((done) => {
          http.closeAllConnections();
          http.close(() => done());
        }),
      });
    });
  });
}
