# Devnet run

Agent wallet [`8i8D9Z6BJXv8XT7xyLKcwTcu5EbGPR4rR3L7XgEMuoW9`](https://explorer.solana.com/address/8i8D9Z6BJXv8XT7xyLKcwTcu5EbGPR4rR3L7XgEMuoW9?cluster=devnet), test token dUSD [`7bQhwifYagXuZS3WGWDEzPrZtBtKVwxHxCwGv629n3Bk`](https://explorer.solana.com/address/7bQhwifYagXuZS3WGWDEzPrZtBtKVwxHxCwGv629n3Bk?cluster=devnet).

| Step | Transaction | Explorer shows |
| --- | --- | --- |
| gas for the agent wallet | [`2icBa9XK…`](https://explorer.solana.com/tx/2icBa9XKS32m37LqMCyVph83DrA1rBoH61bzw4HxBKxXCsGwkwrEhT4We628E3AZrCVCjf251mCFrLGoZdfhjbGG?cluster=devnet) | public |
| register vendor hosting | [`2httwjMx…`](https://explorer.solana.com/tx/2httwjMxXytWeMijEDLVAaYWTtHSdZWjKDEJmzZNVkqYbF5tA6nrVRuiuumSj29dMfV5aDTTQwGcTiNPfrvpnHeK?cluster=devnet) | public |
| register vendor data | [`2W9ZHvZi…`](https://explorer.solana.com/tx/2W9ZHvZieyRKSs7DeTVKcGHC9kfKbaVuLS6Q2ZdGmEBw2iiKuT3iACc37PGZfEZsyabtg4r2m23oMivPYrh4z3XT?cluster=devnet) | public |
| register vendor unknown | [`38B8x8G7…`](https://explorer.solana.com/tx/38B8x8G7ySWsiYtYugxeBpBgaCKZwQQCiGrv1QrJLHkDECUUKCphTMdAFBxTcdmbnYtVT18GxW8ybKYa5GdKxpeB?cluster=devnet) | public |
| create test dUSD mint | [`3tpgNq7Y…`](https://explorer.solana.com/tx/3tpgNq7Y3qttkfcqcwtwgijMbjaAWJ7AeK1nJKSLEPSYBsiMkQVS91D27jBkxnYdGwrNKnDSkjg9n29KfLok54DS?cluster=devnet) | public |
| deposit 5,000.00 dUSD into the pool | [`hxtjd1cq…`](https://explorer.solana.com/tx/hxtjd1cqVBKP6Ah5EUNfjoQCB6qzt4tzRereSfLyoRXbpdWAt3YJmMVK8XEHBp5bUm75xMgm59RwTzrKZXmw7Uf?cluster=devnet) | public |
| INV-101: cut an exact note (self-transfer) | [`4C8fzhg6…`](https://explorer.solana.com/tx/4C8fzhg6YafTovyLd5hvgYSwdo34w2YeqBqwDjMMEhvkLFQpjvuGBAeRooBq3nVcCpQzhTjG99oT5BwWQP7ukemY?cluster=devnet) | agent → agent, amounts encrypted |
| INV-101: pay Cloud hosting | [`4fakC2Qz…`](https://explorer.solana.com/tx/4fakC2Qz7j5J6LyJ6RaY6ZbHoGAuKGBzngVoRNbXZQUhLiq167NFe3XSjQFptUEmevzWBF94Ejt414vzjpMfBiYH?cluster=devnet) | agent → vendor, asset and amount encrypted |
| INV-103: denied | – | no transaction (recipient is not on the payee allowlist) |
| INV-102: cut an exact note (self-transfer) | [`2YQRiUtL…`](https://explorer.solana.com/tx/2YQRiUtLTSwLeheZDG9K2pkCEd8DgtDkWahvhR4e6LhvL4eYULfiHpEa1XqhnHTyKNhx8CSEeEdo64SLU4QTUeFq?cluster=devnet) | agent → agent, amounts encrypted |
| INV-102: pay Market data API | [`nkXRvzeH…`](https://explorer.solana.com/tx/nkXRvzeHcjrUAzXfKUe23CoLNbMbnPsP8N2wD2RswYpGU1grz2xXFEG2SBsfsLtEucKtFZpRt8gwD6ey7ivoDfc?cluster=devnet) | agent → vendor, asset and amount encrypted |

## Checks from outside the server

- INV-101: vendor wallet decrypts 240.00 dUSD with its own keys (invoice 240.00 dUSD) – ok
- INV-101: receipt VERIFIED (7/7 checks)
- INV-102: vendor wallet decrypts 1,250.00 dUSD with its own keys (invoice 1,250.00 dUSD) – ok
- INV-102: receipt VERIFIED (7/7 checks)

Sent in total: 1,490.00 dUSD.
