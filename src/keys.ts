import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ShieldedKeypair, SigningKey } from '@heliuslabs/spr';

/**
 * Throwaway devnet identities: a 32-byte Ed25519 seed per file under .keys/
 * (git-ignored), so a rerun reuses the funded treasury. The Solana signer and
 * the shielded keys (viewing, nullifier) all derive from that one seed.
 */
export async function loadOrCreateShielded(path: string): Promise<ShieldedKeypair> {
  let seed: Uint8Array;
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== 32) throw new Error(`invalid seed file ${path}`);
    seed = Uint8Array.from(parsed as number[]);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    seed = crypto.getRandomValues(new Uint8Array(32));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify([...seed]), { mode: 0o600 });
  }
  try {
    return ShieldedKeypair.fromKeypair(SigningKey.fromEd25519Bytes(seed as Parameters<typeof SigningKey.fromEd25519Bytes>[0]));
  } finally {
    seed.fill(0);
  }
}
