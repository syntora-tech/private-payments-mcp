import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

describe('MCP server, end to end with an in-memory wallet', () => {
  it('auto-pays, holds for approval, refuses, then pays after approval', async () => {
    const { stdout } = await promisify(execFile)('pnpm', ['-s', 'exec', 'tsx', 'src/offline-demo.ts']);
    const outcomes = [...stdout.matchAll(/"status": "(sent|pending_approval|denied)",\n  "invoiceId"/g)].map((m) => m[1]);
    expect(outcomes).toEqual(['sent', 'pending_approval', 'denied', 'sent']);
    expect(stdout).toContain('"privateBalance": "3,510.00 dUSD"');
    expect(stdout).toContain('(redacted)');
  }, 30_000);
});
