import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

/**
 * The tool calls an agent makes for "pay this week's invoices", scripted so the
 * run is reproducible. With a real model (Claude Desktop, Claude Code) the same
 * tools are called in whatever order the model chooses; the server's answers
 * and limits are the same.
 */
export interface Step {
  readonly actor: 'agent' | 'operator';
  readonly call: string;
  readonly result: unknown;
}

export async function scriptedSession(client: Client, approve: (invoiceId: string) => Promise<string>): Promise<Step[]> {
  const steps: Step[] = [];
  const call = async (name: string, args: Record<string, string> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { type: string; text: string }[])[0]?.text ?? '';
    const result = JSON.parse(text) as unknown;
    steps.push({ actor: 'agent', call: Object.keys(args).length ? `${name}(${JSON.stringify(args)})` : `${name}()`, result });
    return result as Record<string, unknown>;
  };

  await call('private_balance');
  const invoices = (await call('list_invoices')) as unknown as { id: string; status: string }[];
  const waiting: string[] = [];
  for (const inv of invoices.filter((i) => i.status === 'unpaid')) {
    const r = await call('pay_invoice', { invoiceId: inv.id });
    if (r['status'] === 'pending_approval') waiting.push(inv.id);
  }
  for (const id of waiting) {
    steps.push({ actor: 'operator', call: `pnpm approve ${id}`, result: await approve(id) });
    await call('pay_invoice', { invoiceId: id });
  }
  const paid = ((await call('list_invoices')) as unknown as { id: string; status: string }[]).filter((i) => i.status === 'sent');
  if (paid[0]) await call('get_receipt', { invoiceId: paid[0].id });
  await call('private_balance');
  return steps;
}

/** Markdown transcript; receipts are shortened because they carry a viewing key. */
export function transcript(steps: readonly Step[], redactReceipts = true): string {
  const out: string[] = [];
  for (const s of steps) {
    let result = s.result;
    if (redactReceipts && result && typeof result === 'object' && 'receipt' in result) {
      const r = result as { receipt: { txViewingKey: string }; verifyLink: string };
      result = { ...r, receipt: { ...r.receipt, txViewingKey: `${r.receipt.txViewingKey.slice(0, 8)}… (redacted)` }, verifyLink: `${r.verifyLink.split('#')[0]}#r=… (redacted)` };
    }
    out.push(`**${s.actor === 'agent' ? 'Agent →' : 'Operator $'}** \`${s.call}\``, '', '```json', typeof result === 'string' ? JSON.stringify(result) : JSON.stringify(result, null, 2), '```', '');
  }
  return out.join('\n');
}
