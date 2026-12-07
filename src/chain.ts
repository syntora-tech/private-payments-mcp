// sendAndConfirmFactory and setupTestToken are adapted from
// helius-labs/zolana-examples (Apache-2.0), typescript-client/src/lib.ts.
import {
  appendTransactionMessageInstructions,
  assertIsTransactionWithBlockhashLifetime,
  createTransactionMessage,
  generateKeyPairSigner,
  getSignatureFromTransaction,
  lamports,
  pipe,
  sendTransactionWithoutConfirmingFactory,
  setTransactionMessageConfig,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Instruction,
  type Signature,
  type TransactionSigner,
} from '@solana/kit';
import type { createSprClient } from '@heliuslabs/spr';
import { getCreateAccountInstruction } from '@solana-program/system';
import {
  getInitializeAccount3Instruction,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  getTokenSize,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';

export type Client = Awaited<ReturnType<typeof createSprClient>>;

export interface Confirmed {
  readonly signature: Signature;
  /** Landing slot; gates the indexer reads that follow. */
  readonly slot: bigint;
}

export type SendAndConfirm = (instructions: readonly Instruction[]) => Promise<Confirmed>;

export function sendAndConfirmFactory(client: Client, feePayer: TransactionSigner): SendAndConfirm {
  const send = sendTransactionWithoutConfirmingFactory({ rpc: client.solanaRpc });
  return async (instructions) => {
    const { value: lifetime } = await client.solanaRpc.getLatestBlockhash().send();
    const signed = await signTransactionMessageWithSigners(
      pipe(
        createTransactionMessage({ version: 1 }),
        (m) => setTransactionMessageFeePayerSigner(feePayer, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
        // Shielded transactions verify a Groth16 proof on-chain and load the
        // pool's state tree accounts, hence the raised limits.
        (m) =>
          setTransactionMessageConfig(
            { computeUnitLimit: 450_000, loadedAccountsDataSizeLimit: 64 * 1024 * 1024 },
            m,
          ),
        (m) => appendTransactionMessageInstructions(instructions, m),
      ),
    );
    assertIsTransactionWithBlockhashLifetime(signed);
    await send(signed, { commitment: 'confirmed' });
    const signature = getSignatureFromTransaction(signed);
    const slot = await client.confirmTransaction(signature);
    return { signature, slot };
  };
}

/** A fresh 6-decimal test stablecoin minted to the treasury's public token account. */
export async function createTestStablecoin(
  client: Client,
  sendAndConfirm: SendAndConfirm,
  authority: TransactionSigner,
  supply: bigint,
): Promise<{ mint: Address; sourceToken: Address; signature: Signature }> {
  const mint = await generateKeyPairSigner();
  const sourceToken = await generateKeyPairSigner();
  const mintRent = await client.solanaRpc.getMinimumBalanceForRentExemption(BigInt(getMintSize())).send();
  const tokenRent = await client.solanaRpc.getMinimumBalanceForRentExemption(BigInt(getTokenSize())).send();
  const { signature } = await sendAndConfirm([
    getCreateAccountInstruction({
      payer: authority,
      newAccount: mint,
      lamports: mintRent,
      space: getMintSize(),
      programAddress: TOKEN_PROGRAM_ADDRESS,
    }),
    getInitializeMint2Instruction({ mint: mint.address, decimals: 6, mintAuthority: authority.address, freezeAuthority: null }),
    getCreateAccountInstruction({
      payer: authority,
      newAccount: sourceToken,
      lamports: tokenRent,
      space: getTokenSize(),
      programAddress: TOKEN_PROGRAM_ADDRESS,
    }),
    getInitializeAccount3Instruction({ account: sourceToken.address, mint: mint.address, owner: authority.address }),
    getMintToInstruction({ mint: mint.address, token: sourceToken.address, mintAuthority: authority, amount: supply }),
  ]);
  return { mint: mint.address, sourceToken: sourceToken.address, signature };
}

/** Tops the fee payer up from the devnet faucet; returns false when the faucet refuses. */
export async function ensureSol(client: Client, address: Address, minLamports: bigint): Promise<boolean> {
  if ((await client.getBalance(address)) >= minLamports) return true;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sig = await client.solanaRpc.requestAirdrop(address, lamports(1_000_000_000n)).send();
      await client.confirmTransaction(sig);
      if ((await client.getBalance(address)) >= minLamports) return true;
    } catch {
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
  return (await client.getBalance(address)) >= minLamports;
}

export { TOKEN_PROGRAM_ADDRESS };
