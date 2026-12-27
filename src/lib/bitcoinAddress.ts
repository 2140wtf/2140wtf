/**
 * Lightweight mainnet Bitcoin address validation (no btc-signer dependency).
 *
 * Mirrors `@scure/btc-signer`'s `Address(NETWORK).decode` acceptance rules for
 * the standard mainnet address forms so form validation and payment-target
 * parsing don't pull the PSBT/transaction bundle into the entry chunk.
 */
import { bech32, bech32m, createBase58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';

const base58check = createBase58check(sha256);

export function validateBitcoinAddress(address: string): boolean {
  if (typeof address !== 'string' || address.length < 14 || address.length > 74) return false;
  try {
    if (address.toLowerCase().startsWith('bc1')) {
      let res;
      try {
        res = bech32.decode(address);
        if (res.words[0] !== 0) throw new Error('bech32: wrong version');
      } catch {
        res = bech32m.decode(address);
        if (res.words[0] === 0) throw new Error('bech32m: wrong version');
      }
      if (res.prefix !== 'bc') return false;
      const [version, ...program] = res.words;
      const data = bech32.fromWords(program);
      if (data.length < 2 || data.length > 40) return false;
      if (version > 16) return false;
      if (version === 0) return data.length === 20 || data.length === 32;
      if (version === 1) return data.length === 32;
      return false;
    }
    const data = base58check.decode(address);
    if (data.length !== 21) return false;
    // P2PKH (0x00) or P2SH (0x05)
    return data[0] === 0x00 || data[0] === 0x05;
  } catch {
    return false;
  }
}
