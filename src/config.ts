import type { SprClientConfig } from '@heliuslabs/spr';
import { SignedTeePolicy } from '@heliuslabs/spr/client';

export type Network = 'devnet' | 'localnet';

export interface AppConfig {
  readonly network: Network;
  readonly clientConfig: SprClientConfig;
  readonly port: number;
}

function loadDotEnv(): void {
  try {
    process.loadEnvFile('.env');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

/**
 * One Helius endpoint serves Solana RPC, the Privacy Rings indexer and the
 * attested prover. Mainnet is refused on purpose: this is a devnet demo with
 * throwaway keys stored in plain files.
 */
export function loadConfig(): AppConfig {
  loadDotEnv();
  const env = process.env;
  const apiKey = env['API_KEY']?.trim();
  const endpoint =
    env['SPR_ENDPOINT']?.trim() ||
    (apiKey && apiKey !== 'YOUR_KEY'
      ? `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`
      : undefined);
  if (!endpoint) throw new Error('set API_KEY (or SPR_ENDPOINT) in .env – see .env.example');

  const host = new URL(endpoint).hostname;
  if (host.includes('mainnet')) throw new Error('mainnet endpoints are refused by this demo');
  const local = host === '127.0.0.1' || host === 'localhost';
  if (!local && host !== 'devnet.helius-rpc.com') {
    throw new Error(`unsupported endpoint host ${host}: use devnet.helius-rpc.com or a local stack`);
  }

  const indexerUrl = env['SPR_INDEXER_URL']?.trim();
  const proverUrl = env['SPR_PROVER_URL']?.trim();
  const clientConfig: SprClientConfig = local
    ? {
        solanaRpcUrl: endpoint,
        proofDataSource: 'client',
        allowInsecureHttp: true,
        ...(indexerUrl ? { indexerUrl } : {}),
        ...(proverUrl ? { proverUrl } : {}),
      }
    : {
        solanaRpcUrl: endpoint,
        proofDataSource: 'prover',
        // Verify the prover's TEE attestation against Helius' signed devnet policy
        // before sending it witness data.
        proverTee: SignedTeePolicy.forNetwork('devnet'),
      };

  return {
    network: local ? 'localnet' : 'devnet',
    clientConfig: Object.freeze(clientConfig),
    port: Number(env['PORT'] ?? 8787),
  };
}

export function explorerTx(signature: string, network: Network): string {
  return network === 'devnet'
    ? `https://explorer.solana.com/tx/${signature}?cluster=devnet`
    : `https://explorer.solana.com/tx/${signature}?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899`;
}

export function explorerAddress(address: string, network: Network): string {
  return network === 'devnet'
    ? `https://explorer.solana.com/address/${address}?cluster=devnet`
    : `https://explorer.solana.com/address/${address}?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899`;
}
