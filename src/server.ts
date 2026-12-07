/**
 * MCP server (stdio) that lets an AI agent pay invoices privately through
 * Solana Privacy Rings. The agent picks an invoice; amount and recipient come
 * from the invoice file, and the policy decides. There is deliberately no tool
 * to approve, to change the policy or to pay an arbitrary address.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { PaymentsService } from './payments.ts';
import { createService, loadRuntime } from './runtime.ts';
import { DevnetWallet } from './wallet.ts';

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });
const invoiceId = { invoiceId: z.string().describe('Invoice id from list_invoices, e.g. INV-101') };

export function buildServer(service: PaymentsService): McpServer {
  const server = new McpServer({ name: 'private-payments', version: '0.1.0' });

  server.registerTool(
    'list_invoices',
    { title: 'List invoices', description: 'Invoices in the inbox with their payment status.', annotations: { readOnlyHint: true } },
    async () => json(await service.listInvoices()),
  );

  server.registerTool(
    'private_balance',
    {
      title: 'Private balance',
      description: 'Private (shielded) balance of the agent wallet, what was sent in the last 24 h and the spending limits.',
      annotations: { readOnlyHint: true },
    },
    async () => json(await service.balance()),
  );

  server.registerTool(
    'pay_invoice',
    {
      title: 'Pay invoice privately',
      description:
        'Pay one invoice from the inbox with an encrypted amount. The spending policy decides: small payments to allowlisted vendors go out at once, larger ones wait for a human, anything else is refused. Safe to call again: an invoice is never paid twice.',
      inputSchema: invoiceId,
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ invoiceId }) => json(await service.payInvoice(invoiceId)),
  );

  server.registerTool(
    'payment_status',
    { title: 'Payment status', description: 'Status of one invoice payment.', inputSchema: invoiceId, annotations: { readOnlyHint: true } },
    async ({ invoiceId }) => json(await service.paymentStatus(invoiceId)),
  );

  server.registerTool(
    'get_receipt',
    {
      title: 'Get payment receipt',
      description: 'A receipt that proves this one payment (amount, asset, recipient) to the vendor or an auditor without revealing any other balance or payment.',
      inputSchema: invoiceId,
      annotations: { readOnlyHint: true },
    },
    async ({ invoiceId }) => json(await service.getReceipt(invoiceId)),
  );

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // stdout carries the protocol; anything else goes to stderr.
  console.log = (...args: unknown[]) => console.error(...args);
  const rt = await loadRuntime();
  const wallet = await DevnetWallet.open({ ...rt.asset, log: (m) => console.error(m) });
  await buildServer(createService(rt, wallet)).connect(new StdioServerTransport());
  console.error(`private-payments MCP server ready, wallet ${wallet.address}`);
}
