/**
 * The agent's private wallet on devnet. Every payment leaves exactly one
 * output: if no note of the exact amount exists, a private self-transfer cuts
 * one out first. A transaction viewing key opens every output of its
 * transaction, so a payment with change would hand the vendor the agent's
 * remaining balance along with the receipt.
 */
import { join } from 'node:path';
import type { Address } from '@solana/kit';
import { createSprClient, initializePoseidon, type ShieldedKeypair } from '@heliuslabs/spr';
import { atSlot, LocalKeys } from '@heliuslabs/spr/client';
import { transactInstruction } from '@heliuslabs/spr/interface';
import type { IndexedShieldedTransaction } from '@heliuslabs/spr/internal';
import { AssetRegistry, ConfidentialTransfer, LocalShieldedKeys, ProofInputUtxo, Wallet, type Utxo } from '@heliuslabs/spr/transaction';
import { resolveRegisteredAddress, syncWallet } from '@heliuslabs/spr/wallet';
import { sendAndConfirmFactory, type Client, type Confirmed, type SendAndConfirm } from './chain.ts';
import { loadConfig, type AppConfig } from './config.ts';
import { verifyDisclosure } from './disclose.ts';
import { loadOrCreateShielded } from './keys.ts';
import type { PaidTransfer, PrivateWallet } from './payments.ts';
import { toHex, type Receipt } from './receipt.ts';
import { assetIdOf } from './verify.ts';

/** At most this many notes are merged into one payment; more needs a merge first. */
const MAX_INPUTS = 4;

export interface DevnetWalletOptions {
  readonly mint: Address;
  readonly symbol: string;
  readonly decimals: number;
  readonly keyFile?: string;
  readonly log?: (msg: string) => void;
}

export class DevnetWallet implements PrivateWallet {
  private constructor(
    readonly config: AppConfig,
    readonly client: Client,
    readonly keypair: ShieldedKeypair,
    private readonly send: SendAndConfirm,
    private readonly assets: AssetRegistry,
    private readonly assetId: bigint,
    private readonly wallet: Wallet,
    private readonly o: DevnetWalletOptions,
  ) {}

  static async open(o: DevnetWalletOptions): Promise<DevnetWallet> {
    const config = loadConfig();
    await initializePoseidon();
    const client = await createSprClient(config.clientConfig);
    const keypair = await loadOrCreateShielded(o.keyFile ?? join('.keys', config.network, 'agent.json'));
    const assetId = await assetIdOf(client, o.mint);
    if (assetId === undefined) throw new Error(`mint ${o.mint} is not registered with Privacy Rings; run pnpm setup:devnet`);
    const assets = new AssetRegistry();
    assets.insert(assetId, o.mint);
    const wallet = new Wallet({ identity: keypair.shieldedAddress(), registry: assets });
    return new DevnetWallet(config, client, keypair, sendAndConfirmFactory(client, keypair.toSolanaSigner()), assets, assetId, wallet, o);
  }

  get address(): string {
    return this.keypair.toSolanaSigner().address;
  }

  private log(msg: string): void {
    this.o.log?.(msg);
  }

  private async sync(after?: Confirmed): Promise<readonly Utxo[]> {
    await syncWallet({
      wallet: this.wallet,
      keys: LocalShieldedKeys.fromKeypair(this.keypair),
      client: this.client,
      ...(after ? { config: { requireSlot: after.slot } } : {}),
    });
    return this.wallet.balance(this.o.mint).utxos;
  }

  async balance(): Promise<bigint> {
    return (await this.sync()).reduce((s, u) => s + u.amount, 0n);
  }

  private async transfer(inputs: readonly Utxo[], to: ReturnType<ShieldedKeypair['shieldedAddress']>, units: bigint): Promise<Confirmed> {
    const signer = this.keypair.toSolanaSigner();
    const ct = new ConfidentialTransfer(
      this.keypair.shieldedAddress(),
      inputs.map((u) => ProofInputUtxo.fromKeypair(u, this.keypair)),
      signer.address,
    );
    ct.send(to, this.o.mint, units);
    const data = await this.client.proveTransact(ct.sign(this.keypair, this.assets), LocalKeys.fromKeypair(this.keypair, this.client.proofService));
    return this.send([
      await transactInstruction({ payer: signer, ownerSigners: [signer], inputTree: this.client.tree, outputTree: this.client.tree, data }),
    ]);
  }

  private async indexed(c: Confirmed): Promise<readonly IndexedShieldedTransaction[]> {
    const res = await this.client.getShieldedTransactionsBySignature(c.signature, atSlot(c.slot));
    return res.transactions.map((t) => t.transaction);
  }

  async pay(input: { recipient: string; units: bigint; reference: string }): Promise<PaidTransfer> {
    const resolved = await resolveRegisteredAddress({ rpc: this.client, owner: input.recipient as Address });
    if (!resolved) throw new Error('recipient has not registered a Privacy Rings address');

    let notes = [...(await this.sync())];
    let exact = notes.find((u) => u.amount === input.units);
    let splitSignature: string | undefined;
    if (!exact) {
      // Largest first keeps the input count low.
      notes.sort((a, b) => (a.amount < b.amount ? 1 : a.amount > b.amount ? -1 : 0));
      const inputs: Utxo[] = [];
      let sum = 0n;
      for (const u of notes) {
        if (sum >= input.units || inputs.length === MAX_INPUTS) break;
        inputs.push(u);
        sum += u.amount;
      }
      if (sum < input.units) throw new Error('insufficient private balance');
      const split = await this.transfer(inputs, this.keypair.shieldedAddress(), input.units);
      splitSignature = split.signature;
      this.log(`split   ${split.signature}`);
      notes = [...(await this.sync(split))];
      exact = notes.find((u) => u.amount === input.units);
      if (!exact) throw new Error('split landed but the exact note is not indexed yet; retry shortly');
    }

    const sent = await this.transfer([exact], resolved.address, input.units);
    this.log(`pay     ${sent.signature}`);
    // From here on the money has moved: a problem must never surface as a failed
    // payment, or a retry would pay twice.
    const base = { signature: sent.signature, ...(splitSignature ? { splitSignature } : {}) };
    try {
      return { ...base, receipt: await this.receipt(sent, resolved.address, input) };
    } catch (e) {
      return { ...base, warning: `paid, but no receipt yet: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  private async receipt(
    sent: Confirmed,
    recipient: ReturnType<ShieldedKeypair['shieldedAddress']>,
    input: { units: bigint; reference: string },
  ): Promise<Receipt> {
    const txs = await this.indexed(sent);
    const tx = txs.find((t) => t.nullifiers.length > 0);
    if (!tx) throw new Error(`indexer returned no shielded event for ${sent.signature}`);

    const receipt: Receipt = {
      v: 1,
      network: this.config.network,
      signature: sent.signature,
      txViewingKey: toHex(this.keypair.transactionViewingKey(tx.nullifiers[0]!).secretBytes()),
      recipient: toHex(recipient.toBytes()),
      claim: {
        mint: this.o.mint,
        amount: input.units.toString(),
        decimals: this.o.decimals,
        symbol: this.o.symbol,
        reference: input.reference,
      },
    };
    const check = verifyDisclosure({ receipt, transactions: txs, assetIdOfMint: this.assetId, chainStatus: 'confirmed' });
    if (!check.ok) throw new Error(`payment landed but its receipt failed self-check: ${JSON.stringify(check.checks.filter((c) => !c.ok))}`);
    return receipt;
  }
}
