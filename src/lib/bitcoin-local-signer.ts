import { hex } from '@scure/base';
import * as btc from '@scure/btc-signer';
import { pubSchnorr, taprootTweakPrivKey } from '@scure/btc-signer/utils.js';

import {
  assertPsbtFeeWithinCap,
  signPsbtLocal,
  signPsbtLocalHd,
  validateAndDecodeSilentPaymentAddress,
  type PsbtRecipient,
  type PsbtSigningOptions,
} from '@/lib/bitcoin';
import {
  encodePsbtV2,
  parsePsbtV2,
  type PsbtV2Output,
  type PsbtV2Input,
} from '@/lib/psbtV2';
import {
  aggregateSenderPrivateKey,
  computeBip375EcdhShare,
  deriveSilentPaymentOutputs,
  p2trScriptPubKey,
  type SilentPaymentAddress,
  type SilentPaymentInput,
  type SilentPaymentRecipient,
} from '@/lib/silentPayments';
import { generateDLEQProof } from '@/lib/dleq';
import { bitcoinWalletNodeFromNsec } from '@/lib/hdWallet';

/**
 * Cheap sniff: does the hex string contain at least one `PSBT_IN_TAP_BIP32_DERIVATION`
 * row? Used to route legacy single-key PSBTs to `signPsbtLocal` and HD PSBTs to
 * `signPsbtLocalHd`. A full parse follows only when the cheap check matches.
 */
function hasTapBip32Derivation(psbtHex: string): boolean {
  // Look for the input-level tapBip32Derivation key prefix.
  // @scure/btc-signer uses keytype 0x16 for tapBip32Derivation, with a
  // 32-byte x-only pubkey as the keydata => key length 0x21.
  return /2116/i.test(psbtHex);
}

/**
 * Cheap sniff: does the hex string contain at least one `PSBT_OUT_SP_V0_INFO`
 * row? Used to decide whether to take the BIP-375 fast path. A full parse
 * follows only when the cheap version check matches, keeping us off the parser
 * hot path for the common PSBT v0 case.
 */
function hasBip375SpOutputs(psbtHex: string): boolean {
  // PSBT v2 only — peek at the version global. We look for the byte pattern
  // `0x01 0xfb 0x04 0x02 0x00 0x00 0x00` (key-len=1, keytype=0xfb VERSION,
  // val-len=4, value=2). If this isn't a v2 PSBT we can skip BIP-375 entirely.
  if (!/01fb0402000000/i.test(psbtHex)) return false;

  // Hardened check: parse the v2 PSBT and look for an output-level unknown
  // field with keytype 0x09 (PSBT_OUT_SP_V0_INFO) and the exact 67-byte value
  // shape (1 version + 33 scan pubkey + 33 spend pubkey). This avoids false
  // positives where the byte sequence `0109` happened to appear inside unrelated
  // PSBT data.
  try {
    const psbt = parsePsbtV2(psbtHex);
    return psbt.outputs.some((out) =>
      out.unknown.some(
        (u) => u.keyType === 0x09 && u.keyData.length === 0 && u.value.length === 67,
      ),
    );
  } catch {
    return false;
  }
}

/**
 * Resolve BIP-375 silent payment outputs in a PSBT v2 to concrete P2TR
 * outputs, build a finalized PSBT v2 (script written in, signatures
 * present), and return its hex. Assumes every input is the sender's own
 * P2TR — which is the only shape 2140.wtf's wallet produces.
 */
function signBip375PsbtV2Locally(
  psbtHex: string,
  privateKeyHex: string,
  secretKeyBytes: Uint8Array,
  paymentIntents?: PsbtRecipient[],
): string {
  const psbt = parsePsbtV2(psbtHex);
  if (psbt.inputs.length === 0) throw new Error('NSecSignerBtc: PSBT has no inputs.');
  if (psbt.outputs.length === 0) throw new Error('NSecSignerBtc: PSBT has no outputs.');

  // Re-derive the sender's taproot internal pubkey from the private key —
  // every input's `tapInternalKey` is expected to match.
  const internalPubkey = pubSchnorr(secretKeyBytes);
  const senderPayment = btc.p2tr(internalPubkey, undefined, btc.NETWORK);
  const senderScript = senderPayment.script;

  // Derive the BIP-341 *tweaked* private key — the same scalar the wallet
  // uses to sign each P2TR input — and feed it into the BIP-352 sender
  // derivation as the input's contribution.
  const tweakedPrivKey = taprootTweakPrivKey(secretKeyBytes);

  // Pre-signing safety inspection: every input must be a witness UTXO from
  // the sender's own P2TR address, must not request a non-standard sighash,
  // and outputs must not exceed inputs.
  let inputSum = 0n;
  for (let i = 0; i < psbt.inputs.length; i++) {
    const inp = psbt.inputs[i];
    if (!inp.witnessUtxo) {
      throw new Error(`NSecSignerBtc: input ${i} is missing witnessUtxo.`);
    }
    if (inp.witnessUtxo.amount <= 0n) {
      throw new Error(`NSecSignerBtc: input ${i} has a zero or negative value.`);
    }
    if (!bytesEqual(inp.witnessUtxo.script, senderScript)) {
      throw new Error('NSecSignerBtc: input is not from the sender (script mismatch).');
    }
    if (
      inp.sighashType !== undefined &&
      inp.sighashType !== btc.SigHash.DEFAULT &&
      inp.sighashType !== btc.SigHash.ALL
    ) {
      throw new Error(`NSecSignerBtc: input ${i} requests a non-standard sighash type (${inp.sighashType}).`);
    }
    inputSum += inp.witnessUtxo.amount;
  }

  let outputSum = 0n;
  for (let i = 0; i < psbt.outputs.length; i++) {
    outputSum += psbt.outputs[i].amount;
  }
  if (outputSum > inputSum) {
    throw new Error('NSecSignerBtc: PSBT outputs exceed inputs.');
  }
  // Same signing-time fee cap as the PSBT v0 paths: a crafted BIP-375 PSBT
  // must not be able to burn arbitrary value as miner fee.
  assertPsbtFeeWithinCap(inputSum, outputSum, psbt.inputs.length, psbt.outputs.length);

  // SP outputs are identified by an `unknown` row with keytype 0x09 (the
  // BIP-375 PSBT_OUT_SP_V0_INFO field number).
  const O_SP_V0_INFO = 0x09;

  // Resolve every SP output once, since the wallet uses every UTXO and the
  // derivation depends on the full input set's outpoints (BIP-352 picks the
  // lex-smallest outpoint for `input_hash`).
  const allOutpoints = psbt.inputs.map((i) => ({ txid: i.txid, vout: i.vout }));

  // Every input is owned by the same sender key, so each contributes the
  // same tweaked private key to the BIP-352 aggregate `a`.
  const eligibleInputs: SilentPaymentInput[] = psbt.inputs.map((inp) => ({
    txid: inp.txid,
    vout: inp.vout,
    privateKey: tweakedPrivKey,
    isTaproot: true,
  }));

  // Collect all SP recipients up-front so `deriveSilentPaymentOutputs` can
  // group them by scan key and assign `k = 0, 1, …` per group. The PSBT-
  // output order is preserved alongside so we can re-pair derived xonly
  // keys with the right `PsbtV2Output` after derivation.
  const spRecipientIndex: number[] = [];
  const spRecipients: SilentPaymentRecipient[] = [];
  const resolvedOutputs: PsbtV2Output[] = psbt.outputs.map((out, idx) => {
    if (out.script) {
      // In 2140.wtf's BIP-375 PSBTs, the only script output is the sender's
      // change. Reject any other script output so a malicious PSBT can't
      // trick the user into paying a non-SP recipient they didn't review.
      if (!bytesEqual(out.script, senderScript)) {
        throw new Error('NSecSignerBtc: non-silent-payment output is not a change output to the sender.');
      }
      return { type: 'script', amount: out.amount, script: out.script };
    }
    const spInfo = out.unknown.find((u) => u.keyType === O_SP_V0_INFO && u.keyData.length === 0);
    if (!spInfo) {
      throw new Error('NSecSignerBtc: output is missing both PSBT_OUT_SCRIPT and PSBT_OUT_SP_V0_INFO.');
    }
    // value = 1-byte version || 33-byte scan key || 33-byte spend key
    if (spInfo.value.length !== 67) {
      throw new Error('NSecSignerBtc: invalid PSBT_OUT_SP_V0_INFO length.');
    }
    const version = spInfo.value[0];
    if (version !== 0) {
      throw new Error(`NSecSignerBtc: silent payment version ${version} is not supported by the local signer.`);
    }
    const spAddress: SilentPaymentAddress = {
      hrp: 'sp',
      network: 'mainnet',
      version: 0,
      scanPubKey: spInfo.value.slice(1, 34),
      spendPubKey: spInfo.value.slice(34, 67),
    };
    spRecipientIndex.push(idx);
    spRecipients.push({ address: spAddress });
    // Placeholder; filled in after the batch derivation below.
    return { type: 'script', amount: out.amount, script: new Uint8Array(0) };
  });

  if (spRecipients.length > 0) {
    const derived = deriveSilentPaymentOutputs(eligibleInputs, spRecipients, {
      allOutpoints,
      network: 'mainnet',
    });
    // `deriveSilentPaymentOutputs` returns outputs grouped by scan key, in
    // recipient-input order within each group. Walk the result and match
    // each derived xonly back to its original PSBT output by reference-
    // equality on the recipient object — that's how we threaded the
    // PSBT-output index through.
    for (const out of derived) {
      const i = spRecipients.indexOf(out.recipient);
      if (i < 0) throw new Error('NSecSignerBtc: derived SP output has no matching recipient.');
      const psbtIdx = spRecipientIndex[i];
      const script = p2trScriptPubKey(out.xOnlyPubKey);
      resolvedOutputs[psbtIdx] = {
        type: 'script',
        amount: psbt.outputs[psbtIdx].amount,
        script,
      };
    }
  }

  // Compute the BIP-375 global ECDH share + DLEQ proof per recipient scan
  // key. Per BIP-375 §"Computing the ECDH Shares and DLEQ Proofs", a single
  // signer that owns every eligible input should emit one global share per
  // scan key — which is exactly our case (all inputs are P2TR owned by the
  // sender). We attach these to the finalized PSBT v2 so an external
  // BIP-375 verifier can re-derive the output scripts without trusting us.
  const spGlobals: { scanPubKey: Uint8Array; ecdhShare: Uint8Array; dleqProof: Uint8Array }[] = [];
  if (spRecipients.length > 0) {
    const agg = aggregateSenderPrivateKey(eligibleInputs, allOutpoints);
    // Group recipient scan keys, deduplicating so we emit one share per
    // unique scan key (multiple SP outputs to the same recipient share).
    const seen = new Map<string, Uint8Array>();
    for (const r of spRecipients) {
      const hex = bytesToHexLocal(r.address.scanPubKey);
      if (!seen.has(hex)) seen.set(hex, r.address.scanPubKey);
    }
    for (const scanPubKey of seen.values()) {
      const ecdhShare = computeBip375EcdhShare(agg.aggregateScalar, scanPubKey);
      const auxRand = new Uint8Array(32);
      crypto.getRandomValues(auxRand);
      const { proof } = generateDLEQProof({ a: agg.aggregateScalar, B: scanPubKey, auxRand });
      spGlobals.push({ scanPubKey, ecdhShare, dleqProof: proof });
    }
  }

  // Re-encode as a regular (script-only) PSBT v2 so we can hand it off to
  // the @scure/btc-signer PSBT v0 signing path. We emit v2 → convert to v0
  // by leveraging the library's PSBT version handling: the easiest route
  // is to use `Transaction` directly because we control every input/output.
  const tx = new btc.Transaction();
  for (const inp of psbt.inputs) {
    if (!inp.witnessUtxo) {
      throw new Error('NSecSignerBtc: input is missing witnessUtxo.');
    }
    // Verify the witness UTXO's script matches the sender's address — we
    // shouldn't be asked to sign anyone else's UTXOs.
    if (!bytesEqual(inp.witnessUtxo.script, senderScript)) {
      throw new Error('NSecSignerBtc: input is not from the sender (script mismatch).');
    }
    tx.addInput({
      txid: inp.txid,
      index: inp.vout,
      sequence: inp.sequence,
      witnessUtxo: {
        script: inp.witnessUtxo.script,
        amount: inp.witnessUtxo.amount,
      },
      tapInternalKey: internalPubkey,
    });
  }
  for (const out of resolvedOutputs) {
    if (out.type !== 'script') throw new Error('unreachable: SP output left unresolved');
    tx.addOutput({ amount: out.amount, script: out.script });
  }

  const signed = tx.sign(secretKeyBytes, [btc.SigHash.DEFAULT, btc.SigHash.ALL]);
  if (signed === 0) {
    throw new Error('NSecSignerBtc: no inputs were signed.');
  }
  tx.finalize();

  if (paymentIntents) {
    // Every silent payment output must correspond to a user-approved intent
    // — no more, no fewer. Verifying only the first intent would let a
    // crafted multi-output PSBT smuggle in payments the user never approved.
    if (paymentIntents.length !== spRecipients.length) {
      throw new Error(
        `NSecSignerBtc: ${paymentIntents.length} approved payment intent(s) but the PSBT ` +
          `contains ${spRecipients.length} silent payment output(s); refusing to sign.`,
      );
    }
    verifyBip375OutputsMatchIntents(tx, paymentIntents, eligibleInputs, allOutpoints, senderScript);
  }

  // Round-trip back to a finalized PSBT v2 with the resolved scripts plus
  // the input-level final witnesses and any BIP-375 global ECDH shares +
  // DLEQ proofs. The caller's `extractTxFromSignedPsbtV2` will pull out the
  // raw transaction hex from this.
  return finalizedTxToPsbtV2(tx, psbt.inputs, resolvedOutputs, spGlobals);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Verify a finalized BIP-375 transaction against the full set of
 * user-approved silent payment intents. Derives the expected P2TR output
 * for every approved SP address from the input set, then confirms the
 * transaction contains each expected output (amount + scriptPubKey) exactly
 * once and that every other output is change to the sender.
 *
 * All intents are derived in a single `deriveSilentPaymentOutputs` call so
 * recipients that share a scan key get the same per-group `k` indices the
 * sender derivation used.
 */
function verifyBip375OutputsMatchIntents(
  tx: btc.Transaction,
  paymentIntents: PsbtRecipient[],
  eligibleInputs: SilentPaymentInput[],
  allOutpoints: { txid: string; vout: number }[],
  senderScript: Uint8Array,
): void {
  const intentRecipients: SilentPaymentRecipient[] = paymentIntents.map((intent) => {
    const spAddress = validateAndDecodeSilentPaymentAddress(intent.address);
    if (!spAddress) {
      throw new Error('NSecSignerBtc: payment intent is not a valid silent payment address.');
    }
    return { address: spAddress };
  });

  const derived = deriveSilentPaymentOutputs(eligibleInputs, intentRecipients, {
    allOutpoints,
    network: 'mainnet',
  });
  if (derived.length !== paymentIntents.length) {
    throw new Error('NSecSignerBtc: derived silent payment outputs do not match the intent count.');
  }

  // Pair each derived script with its intent's amount. Recipients are
  // matched by reference — each intent produced its own recipient object.
  const remaining = derived.map((out) => {
    const i = intentRecipients.indexOf(out.recipient);
    if (i < 0) {
      throw new Error('NSecSignerBtc: derived SP output has no matching intent.');
    }
    return {
      amount: BigInt(paymentIntents[i].amountSats),
      script: p2trScriptPubKey(out.xOnlyPubKey),
    };
  });

  for (let i = 0; i < tx.outputsLength; i++) {
    const out = tx.getOutput(i);
    const script = out.script;
    if (!script || script.length === 0) {
      throw new Error('NSecSignerBtc: BIP-375 transaction output has no script.');
    }
    if (bytesEqual(script, senderScript)) continue; // change back to the sender

    const idx = remaining.findIndex(
      (expected) => expected.amount === out.amount && bytesEqual(expected.script, script),
    );
    if (idx < 0) {
      throw new Error('NSecSignerBtc: unexpected output in BIP-375 transaction.');
    }
    remaining.splice(idx, 1);
  }

  if (remaining.length > 0) {
    throw new Error('NSecSignerBtc: approved silent payment output is missing.');
  }
}

function bytesToHexLocal(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

/**
 * Serialize a fully-signed `@scure/btc-signer` `Transaction` back into the
 * PSBT v2 wire format with `finalScriptWitness` set on each input and
 * resolved scripts on each output. The library's own `tx.toPSBT(2)` would
 * be simpler but strips unknown fields and brings in v0/v2 hybrid
 * plumbing we don't need — re-emitting through our typed encoder, which
 * knows about `finalScriptWitness` natively, is straightforward.
 */
function finalizedTxToPsbtV2(
  tx: btc.Transaction,
  inputs: { txid: string; vout: number; sequence: number; witnessUtxo?: { amount: bigint; script: Uint8Array } }[],
  outputs: PsbtV2Output[],
  silentPaymentGlobals?: { scanPubKey: Uint8Array; ecdhShare: Uint8Array; dleqProof: Uint8Array }[],
): string {
  const psbtInputs: PsbtV2Input[] = [];
  for (let i = 0; i < tx.inputsLength; i++) {
    const txInp = tx.getInput(i);
    const finalWitness = (txInp.finalScriptWitness ?? []) as Uint8Array[];
    const orig = inputs[i];
    if (!orig.witnessUtxo) {
      throw new Error('finalizedTxToPsbtV2: missing witness UTXO on input.');
    }
    psbtInputs.push({
      txid: orig.txid,
      vout: orig.vout,
      sequence: orig.sequence,
      witnessUtxo: orig.witnessUtxo,
      finalScriptWitness: finalWitness.length > 0 ? finalWitness : undefined,
    });
  }

  return encodePsbtV2({
    inputs: psbtInputs,
    outputs,
    silentPaymentGlobals: silentPaymentGlobals && silentPaymentGlobals.length > 0
      ? silentPaymentGlobals
      : undefined,
    // Once we've resolved every SP output script and signed, BIP-375
    // requires `PSBT_GLOBAL_TX_MODIFIABLE` to be 0.
    txModifiable: silentPaymentGlobals && silentPaymentGlobals.length > 0 ? 0 : undefined,
  });
}

/** Sign a PSBT locally with the Nostr-derived key (BIP-375, HD, or legacy). */
export function signPsbtLocalWithKey(
  keyBytes: Uint8Array,
  psbtHex: string,
  options?: PsbtSigningOptions,
): string {
  if (hasBip375SpOutputs(psbtHex)) {
    return signBip375PsbtV2Locally(
      psbtHex,
      hex.encode(keyBytes),
      keyBytes,
      options?.paymentIntents,
    );
  }
  if (hasTapBip32Derivation(psbtHex)) {
    const accountNode = bitcoinWalletNodeFromNsec(keyBytes);
    return signPsbtLocalHd(psbtHex, accountNode, keyBytes, options);
  }
  return signPsbtLocal(psbtHex, hex.encode(keyBytes), options);
}
