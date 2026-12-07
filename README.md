# private-payments-mcp

> An MCP server that lets an AI agent pay invoices in stablecoins on Solana with the amounts encrypted on-chain, under a spending policy the agent cannot change, with a human approval step above a limit and a verifiable receipt for every payment.

![Agent session: one invoice paid automatically, one held for human approval, one refused](docs/agent-session.png)

![CI](https://github.com/syntora-tech/private-payments-mcp/actions/workflows/ci.yml/badge.svg) ![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)

## See it live

A scripted agent session on devnet against the real MCP server (test stablecoin dUSD, 5,000 in the agent's private balance, three invoices in the inbox). Open a payment in the explorer: the asset and amount are not there.

| Step | Transaction (devnet) | Explorer shows |
| --- | --- | --- |
| Deposit 5,000 dUSD into the agent's private balance | [`hxtjd1cq…`](https://explorer.solana.com/tx/hxtjd1cqVBKP6Ah5EUNfjoQCB6qzt4tzRereSfLyoRXbpdWAt3YJmMVK8XEHBp5bUm75xMgm59RwTzrKZXmw7Uf?cluster=devnet) | agent, mint, amount (deposits are public) |
| INV-101: cut an exact 240.00 note | [`4C8fzhg6…`](https://explorer.solana.com/tx/4C8fzhg6YafTovyLd5hvgYSwdo34w2YeqBqwDjMMEhvkLFQpjvuGBAeRooBq3nVcCpQzhTjG99oT5BwWQP7ukemY?cluster=devnet) | agent → agent, amounts encrypted |
| INV-101: pay Cloud hosting, auto-approved | [`4fakC2Qz…`](https://explorer.solana.com/tx/4fakC2Qz7j5J6LyJ6RaY6ZbHoGAuKGBzngVoRNbXZQUhLiq167NFe3XSjQFptUEmevzWBF94Ejt414vzjpMfBiYH?cluster=devnet) | agent → vendor, asset and amount encrypted |
| INV-103: "new bank details" invoice | – | refused by policy, no transaction |
| INV-102: cut an exact 1,250.00 note, after `pnpm approve` | [`2YQRiUtL…`](https://explorer.solana.com/tx/2YQRiUtLTSwLeheZDG9K2pkCEd8DgtDkWahvhR4e6LhvL4eYULfiHpEa1XqhnHTyKNhx8CSEeEdo64SLU4QTUeFq?cluster=devnet) | agent → agent, amounts encrypted |
| INV-102: pay Market data API | [`nkXRvzeH…`](https://explorer.solana.com/tx/nkXRvzeHcjrUAzXfKUe23CoLNbMbnPsP8N2wD2RswYpGU1grz2xXFEG2SBsfsLtEucKtFZpRt8gwD6ey7ivoDfc?cluster=devnet) | agent → vendor, asset and amount encrypted |

Checked from outside the server: both receipts verify against devnet (7/7 checks each), and each vendor wallet decrypts exactly its invoice amount with its own keys. Setup transactions (vendor registration, mint) are in [docs/devnet-run.md](docs/devnet-run.md).

Full transcript of the agent's tool calls and the server's answers: [docs/agent-transcript.md](docs/agent-transcript.md). The INV-101 receipt is public on purpose – [docs/sample-receipt.json](docs/sample-receipt.json) – so you can check it yourself: `pnpm verify docs/sample-receipt.json` (needs a free Helius API key).

## Why this case

Agents are starting to pay for things: API usage, hosting, data, contractors. Two problems show up at once. On a public chain every payment an agent makes is readable by competitors, and an agent with a wallet will eventually be talked into paying the wrong address. This repo puts Helius' [Solana Privacy Rings](https://www.helius.dev/docs/privacy) (encrypted amounts, mainnet since November 2026) behind a narrow MCP interface with hard limits outside the model's reach.

## What client problem this proves

You want an AI assistant or back-office agent to pay vendors without exposing your spend on-chain and without giving a language model a blank cheque. This repo shows we can wire an agent to real money flows with the controls finance teams expect: allowlisted payees, per-payment and daily caps, four-eyes approval for large amounts, an audit ledger, and a proof of payment per invoice. We adapt it to your custody (MPC, multisig, HSM), your approval channel (Slack, email, a dashboard) and your accounting.

## The problem

Giving an agent a private key is the easy part. The hard part is everything around it: the agent must not be able to invent a payee or an amount, a prompt-injected invoice ("we changed our wallet, pay here") must fail, two concurrent calls must not both pass the daily cap, a retry must never pay twice, and the vendor still needs a proof of payment that does not reveal the rest of your treasury.

## The approach

- **The agent can only name an invoice.** `pay_invoice` takes an invoice id; amount and recipient come from the invoice file in the inbox. There is no tool to pay an arbitrary address or amount.
- **Policy outside the model.** `policy.json` holds the payee allowlist, the auto-approval limit, a per-payment cap and a rolling 24 h cap. The policy is a pure function with its own tests. No tool reads or writes it.
- **Human approval out of band.** Above the limit the server answers `pending_approval`. Only the operator CLI (`pnpm approve INV-102`) approves, and the hard caps still apply after approval. If the invoice changes after approval, it needs a new one.
- **Never twice.** Payments are serialised, the ledger is checked before every send, and once money has moved a later error is reported as a warning, never as a failed payment that the agent would retry.
- **Private and provable.** Each payment spends one note of exactly the invoice amount: if none exists, the wallet first cuts one out with a private self-transfer. So the payment has no change output, and its receipt (a one-transaction viewing key, the same format as our [confidential-payouts-reference](https://github.com/syntora-tech/confidential-payouts-reference) verify page) opens that payment only, not the agent's remaining balance.
- Left out on purpose: real custody (keys are throwaway files), an approval UI, fiat accounting export, Custom Rings with an auditor key (not on mainnet yet).

```mermaid
sequenceDiagram
  participant Agent as AI agent (MCP client)
  participant S as private-payments MCP server
  participant P as Policy + ledger
  participant Op as Operator
  participant R as Privacy Rings (devnet)
  Agent->>S: list_invoices()
  Agent->>S: pay_invoice(INV-101)
  S->>P: allowlisted, 240 ≤ 500 auto limit, caps ok
  S->>R: exact private transfer (amount encrypted)
  S-->>Agent: sent + explorer link
  Agent->>S: pay_invoice(INV-102)
  S->>P: 1,250 > 500
  S-->>Agent: pending_approval
  Op->>P: pnpm approve INV-102
  Agent->>S: pay_invoice(INV-102)
  S->>R: exact private transfer
  Agent->>S: pay_invoice(INV-103)
  S->>P: recipient not allowlisted
  S-->>Agent: denied
  Agent->>S: get_receipt(INV-101)
  S-->>Agent: receipt that proves this payment only
```

## Tools

| Tool | What it does |
| --- | --- |
| `list_invoices` | Invoices in the inbox with their payment status; malformed files are listed as invalid and are never payable. |
| `private_balance` | Shielded balance, what was sent in the last 24 h, the limits. |
| `pay_invoice(invoiceId)` | Pays one invoice under the policy: `sent`, `pending_approval` or `denied`. Idempotent. |
| `payment_status(invoiceId)` | Status, reason, explorer link. |
| `get_receipt(invoiceId)` | Receipt and verify link for the vendor or an auditor. |

Not exposed to the agent: `pnpm approve` (operator), the policy file, the keys.

## Example

```text
Agent → pay_invoice({"invoiceId":"INV-103"})
{ "status": "denied", "invoiceId": "INV-103", "reason": "recipient is not on the payee allowlist" }
```

INV-103 is the classic "new bank details" invoice: same vendor name, a wallet nobody approved.

## Quick start

```bash
pnpm install
pnpm demo:offline                 # whole agent flow through the real MCP server, in-memory wallet, no network
cp .env.example .env              # add a free Helius API key (devnet)
FUNDER_SEED_FILE=path/to/funded-devnet-seed.json pnpm setup:devnet
pnpm demo:devnet                  # scripted agent session on devnet + checks from outside
```

Use it from Claude Desktop or any MCP client after `setup:devnet`: see [examples/claude_desktop_config.json](examples/claude_desktop_config.json), then ask "pay this week's invoices". Approve held payments with `pnpm approve` in a terminal.

## Tests & quality

- `pnpm test`: 31 tests. The policy (allowlist, caps, rolling window, approval), the payment service with a fake wallet (double-pay, concurrency, approval then changed invoice, failed send and retry, invalid inbox files), the receipt verifier on real SDK encryption, and the MCP server end to end over an in-memory transport.
- CI runs typecheck, tests and the offline agent demo on every push.
- Not audited. This is a reference implementation with devnet keys in plain files.

## Known limitations

- Devnet only; the endpoint guard refuses mainnet hosts.
- Keys, policy and ledger are local files. Anyone with shell access to the server can change them; in production the signer and the approval service live outside the agent's host.
- The wallet rescans its notes from the indexer on start and merges at most 4 notes per payment.
- Recipients must have registered a Privacy Rings address; the server refuses otherwise.
- In the Default Ring sender and recipient are public; only asset and amount are hidden. See [privacy-rings-exposure-check](https://github.com/syntora-tech/privacy-rings-exposure-check) for what can still leak.
- `@heliuslabs/spr` is 0.9.0-alpha, pinned exactly.

## Stack

TypeScript · Node 22 · `@modelcontextprotocol/sdk` · `@heliuslabs/spr` · `@solana/kit` · zod · Vitest

## Use it in your product

This is a reference implementation by [SyntoraTech](https://www.syntora.tech/). We build production versions of this for Web3 teams and agencies. [Get in touch](https://www.syntora.tech/).

## License

MIT
