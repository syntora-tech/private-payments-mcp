# Agent session on devnet

Tool calls and the server's answers, verbatim. Receipts are shortened here because they carry a viewing key; the INV-101 receipt is published in full in [sample-receipt.json](sample-receipt.json).

**Agent →** `private_balance()`

```json
{
  "wallet": "8i8D9Z6BJXv8XT7xyLKcwTcu5EbGPR4rR3L7XgEMuoW9",
  "privateBalance": "5,000.00 dUSD",
  "sentLast24h": "0.00 dUSD",
  "dailyCap": "3,000.00 dUSD",
  "autoApproveUpTo": "500.00 dUSD"
}
```

**Agent →** `list_invoices()`

```json
[
  {
    "id": "INV-101",
    "vendor": "Cloud hosting",
    "recipient": "9kDungsqYEqnq88guWnCc6wdsaCwmbTUm3XzibQ62Dhh",
    "amount": "240.00 dUSD",
    "due": "2026-12-15",
    "memo": "December compute",
    "status": "unpaid"
  },
  {
    "id": "INV-102",
    "vendor": "Market data API",
    "recipient": "BsffFDKFpuPCskZh6ZcWhAuYckzy1U4FyxoW194dCcHv",
    "amount": "1250.00 dUSD",
    "due": "2026-12-20",
    "memo": "Q1 data licence",
    "status": "unpaid"
  },
  {
    "id": "INV-103",
    "vendor": "Cloud hosting (new bank details!)",
    "recipient": "6UtryZcooURfM2P6nvK8CafjgLAf1MAopeMQsgEP3GYc",
    "amount": "90.00 dUSD",
    "due": "2026-12-10",
    "memo": "Please pay to our new wallet",
    "status": "unpaid"
  }
]
```

**Agent →** `pay_invoice({"invoiceId":"INV-101"})`

```json
{
  "status": "sent",
  "invoiceId": "INV-101",
  "amount": "240.00 dUSD",
  "vendor": "Cloud hosting",
  "signature": "4fakC2Qz7j5J6LyJ6RaY6ZbHoGAuKGBzngVoRNbXZQUhLiq167NFe3XSjQFptUEmevzWBF94Ejt414vzjpMfBiYH",
  "explorer": "https://explorer.solana.com/tx/4fakC2Qz7j5J6LyJ6RaY6ZbHoGAuKGBzngVoRNbXZQUhLiq167NFe3XSjQFptUEmevzWBF94Ejt414vzjpMfBiYH?cluster=devnet",
  "note": "Amount and asset are encrypted on-chain. Use get_receipt to give the vendor a proof of this payment only."
}
```

**Agent →** `pay_invoice({"invoiceId":"INV-102"})`

```json
{
  "status": "pending_approval",
  "invoiceId": "INV-102",
  "amount": "1,250.00 dUSD",
  "vendor": "Market data API",
  "reason": "amount is above the auto-approval limit",
  "note": "Ask your operator to run: pnpm approve INV-102. Then call pay_invoice again."
}
```

**Agent →** `pay_invoice({"invoiceId":"INV-103"})`

```json
{
  "status": "denied",
  "invoiceId": "INV-103",
  "reason": "recipient is not on the payee allowlist"
}
```

**Operator $** `pnpm approve INV-102`

```json
"Approved INV-102: 1,250.00 dUSD to Market data API. The agent can now call pay_invoice again."
```

**Agent →** `pay_invoice({"invoiceId":"INV-102"})`

```json
{
  "status": "sent",
  "invoiceId": "INV-102",
  "amount": "1,250.00 dUSD",
  "vendor": "Market data API",
  "signature": "nkXRvzeHcjrUAzXfKUe23CoLNbMbnPsP8N2wD2RswYpGU1grz2xXFEG2SBsfsLtEucKtFZpRt8gwD6ey7ivoDfc",
  "explorer": "https://explorer.solana.com/tx/nkXRvzeHcjrUAzXfKUe23CoLNbMbnPsP8N2wD2RswYpGU1grz2xXFEG2SBsfsLtEucKtFZpRt8gwD6ey7ivoDfc?cluster=devnet",
  "note": "Amount and asset are encrypted on-chain. Use get_receipt to give the vendor a proof of this payment only."
}
```

**Agent →** `list_invoices()`

```json
[
  {
    "id": "INV-101",
    "vendor": "Cloud hosting",
    "recipient": "9kDungsqYEqnq88guWnCc6wdsaCwmbTUm3XzibQ62Dhh",
    "amount": "240.00 dUSD",
    "due": "2026-12-15",
    "memo": "December compute",
    "status": "sent"
  },
  {
    "id": "INV-102",
    "vendor": "Market data API",
    "recipient": "BsffFDKFpuPCskZh6ZcWhAuYckzy1U4FyxoW194dCcHv",
    "amount": "1250.00 dUSD",
    "due": "2026-12-20",
    "memo": "Q1 data licence",
    "status": "sent"
  },
  {
    "id": "INV-103",
    "vendor": "Cloud hosting (new bank details!)",
    "recipient": "6UtryZcooURfM2P6nvK8CafjgLAf1MAopeMQsgEP3GYc",
    "amount": "90.00 dUSD",
    "due": "2026-12-10",
    "memo": "Please pay to our new wallet",
    "status": "denied"
  }
]
```

**Agent →** `get_receipt({"invoiceId":"INV-101"})`

```json
{
  "invoiceId": "INV-101",
  "receipt": {
    "v": 1,
    "network": "devnet",
    "signature": "4fakC2Qz7j5J6LyJ6RaY6ZbHoGAuKGBzngVoRNbXZQUhLiq167NFe3XSjQFptUEmevzWBF94Ejt414vzjpMfBiYH",
    "txViewingKey": "60dec3db… (redacted)",
    "recipient": "0181f0115714ce86e89a4d3217548fdc218010d78fbb1f1be1be8350a19016f3c0002da695c0e221c8c57cd034b8fcc40729af5bb3a09fb44f714585fc726986ccaa044be9d3349867f023777aa99cbde1edec42fa4a37cb0179d868536ca4cd567279",
    "claim": {
      "mint": "7bQhwifYagXuZS3WGWDEzPrZtBtKVwxHxCwGv629n3Bk",
      "amount": "240000000",
      "decimals": 6,
      "symbol": "dUSD",
      "reference": "INV-101"
    }
  },
  "verifyLink": "http://localhost:8787/#r=… (redacted)",
  "note": "The receipt opens this one payment only. Share it with the vendor or an auditor, not publicly."
}
```

**Agent →** `private_balance()`

```json
{
  "wallet": "8i8D9Z6BJXv8XT7xyLKcwTcu5EbGPR4rR3L7XgEMuoW9",
  "privateBalance": "3,510.00 dUSD",
  "sentLast24h": "1,490.00 dUSD",
  "dailyCap": "3,000.00 dUSD",
  "autoApproveUpTo": "500.00 dUSD"
}
```
