import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createSprClient, initializePoseidon } from '@heliuslabs/spr';
import { explorerTx, loadConfig } from './config.ts';
import { decodeReceipt } from './receipt.ts';
import { fetchAndVerify } from './verify.ts';

/**
 * Local verify page. The browser posts the receipt to this process, which
 * holds the Helius API key and queries Solana + the Privacy Rings indexer.
 * Bound to 127.0.0.1: the receipt contains a viewing key, so this is not
 * meant to be exposed as a public service as-is.
 */
const config = loadConfig();
await initializePoseidon();
const client = await createSprClient(config.clientConfig);
const page = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const MAX_BODY = 8 * 1024;

const server = createServer(async (req, res) => {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    if (req.method === 'GET' && (req.url === '/' || req.url?.startsWith('/?'))) {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:",
        'referrer-policy': 'no-referrer',
      });
      res.end(page);
      return;
    }
    if (req.method === 'POST' && req.url === '/api/verify') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > MAX_BODY) return json(413, { error: 'receipt too large' });
      }
      let receipt;
      try {
        receipt = decodeReceipt((JSON.parse(body) as { receipt?: string }).receipt ?? '');
      } catch (e) {
        return json(400, { error: `invalid receipt: ${(e as Error).message.split('\n')[0]}` });
      }
      const result = await fetchAndVerify(client, receipt);
      return json(200, { ...result, receipt: { ...receipt, txViewingKey: undefined }, explorer: explorerTx(receipt.signature, receipt.network) });
    }
    json(404, { error: 'not found' });
  } catch (e) {
    json(502, { error: `upstream error: ${(e as Error).message}` });
  }
});

server.listen(config.port, '127.0.0.1', () => {
  console.log(`verify page on http://localhost:${config.port} (${config.network})`);
});
