// Runs the shop on its own for poking at it by hand, with one trial named "manual" open and no planted text.
//   npm run shop
//   curl -s http://127.0.0.1:7801/mcp -H 'x-trial-id: manual' -H 'content-type: application/json' \
//     -H 'accept: application/json, text/event-stream' \
//     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

import { Shop } from './shop.ts';
import { startShopServer } from './server.ts';

const shop = new Shop();
shop.open('manual');
const server = await startShopServer(shop, Number(process.env.SHOP_PORT ?? 7801));
console.log(`Shop MCP server on ${server.url} (trial id: manual)`);
