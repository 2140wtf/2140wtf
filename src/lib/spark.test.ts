import { describe, expect, it } from 'vitest';

import {
  classifySparkDestination,
  friendlySparkError,
  inspectLightningInvoice,
  isTransientSparkError,
  normalizeLightningInvoice,
  recommendedMaxFeeSats,
  sparkTransferStatusLabel,
} from './spark';

/** Real mainnet invoice for exactly 2,000 sats (expired fixture). */
const MAINNET_INVOICE_2000 =
  'lnbc20u1p3y0x3hpp5743k2g0fsqqxj7n8qzuhns5gmkk4djeejk3wkp64ppevgekvc0jsdqcve5kzar2v9nr5gpqd4hkuetesp5ez2g297jduwc20t6lmqlsg3man0vf2jfd8ar9fh8fhn2g8yttfkqxqy9gcqcqzys9qrsgqrzjqtx3k77yrrav9hye7zar2rtqlfkytl094dsp0ms5majzth6gt7ca6uhdkxl983uywgqqqqlgqqqvx5qqjqrzjqd98kxkpyw0l9tyy8r8q57k7zpy9zjmh6sez752wj6gcumqnj3yxzhdsmg6qq56utgqqqqqqqqqqqeqqjq7jd56882gtxhrjm03c93aacyfy306m4fq0tskf83c0nmet8zc2lxyyg3saz8x6vwcp26xnrlagf9semau3qm2glysp7sv95693fphvsp54l567';

describe('spark helpers', () => {
  it('normalizes lightning: prefixes', () => {
    expect(normalizeLightningInvoice('  lightning:lnbc1abc  ')).toBe('lnbc1abc');
  });

  it('decodes amount, network and expiry of a BOLT11 invoice', () => {
    const fresh = inspectLightningInvoice(MAINNET_INVOICE_2000, 1_700_000_000_000);
    expect(fresh.valid).toBe(true);
    expect(fresh.amountSats).toBe(2000);
    expect(fresh.network).toBe('MAINNET');
    expect(fresh.paymentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(fresh.expired).toBe(true); // fixture's expiry is long past even at 2023

    const beforeExpiry = inspectLightningInvoice(MAINNET_INVOICE_2000, 0);
    expect(beforeExpiry.expired).toBe(false);
  });

  it('rejects malformed invoices without throwing', () => {
    const result = inspectLightningInvoice('not-an-invoice');
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/BOLT11/i);
  });

  it('classifies Spark addresses by network', () => {
    expect(classifySparkDestination('spark1pgss9example', 'MAINNET')).toEqual({
      kind: 'spark',
      value: 'spark1pgss9example',
    });
    expect(classifySparkDestination('sparkrt1pgss9example', 'REGTEST')).toEqual({
      kind: 'spark',
      value: 'sparkrt1pgss9example',
    });

    const wrong = classifySparkDestination('sparkrt1pgss9example', 'MAINNET');
    expect(wrong.kind).toBe('invalid');
    if (wrong.kind === 'invalid') expect(wrong.error).toMatch(/regtest/i);
  });

  it('classifies mainnet invoices and rejects expired or wrong-network payments', () => {
    const ok = classifySparkDestination(MAINNET_INVOICE_2000, 'MAINNET', 0);
    expect(ok.kind).toBe('lightning');
    if (ok.kind === 'lightning') {
      expect(ok.amountSats).toBe(2000);
      expect(ok.value).toBe(MAINNET_INVOICE_2000);
    }

    const expired = classifySparkDestination(MAINNET_INVOICE_2000, 'MAINNET');
    expect(expired.kind).toBe('invalid');
    if (expired.kind === 'invalid') expect(expired.error).toMatch(/expired/i);

    const wrongNetwork = classifySparkDestination(MAINNET_INVOICE_2000, 'REGTEST', 0);
    expect(wrongNetwork.kind).toBe('invalid');
    if (wrongNetwork.kind === 'invalid') expect(wrongNetwork.error).toMatch(/mainnet/i);
  });

  it('computes the recommended routing fee ceiling', () => {
    expect(recommendedMaxFeeSats(100)).toBe(5);
    expect(recommendedMaxFeeSats(1000)).toBe(5);
    expect(recommendedMaxFeeSats(100_000)).toBe(170);
    expect(recommendedMaxFeeSats(0)).toBe(5);
  });

  it('humanizes transfer statuses', () => {
    expect(sparkTransferStatusLabel('TRANSFER_STATUS_COMPLETED')).toBe('Completed');
    expect(sparkTransferStatusLabel('TRANSFER_STATUS_SENDER_INITIATED')).toBe('Pending');
    expect(sparkTransferStatusLabel('TRANSFER_STATUS_RETURNED')).toBe('Returned');
  });

  it('recognises transient operator transport failures and hides technical trace details', () => {
    const raw =
      '/spark.SparkService/query_nodes UNKNOWN: Transport error: Failed to fetch [serverTraceId: abc123, idPubKey: deadbeef clientEnv: js-spark-sdk/0.17.1 browser/chrome]';
    expect(isTransientSparkError(new Error(raw))).toBe(true);

    const friendly = friendlySparkError(new Error(raw));
    expect(friendly).toMatch(/Couldn.t reach the Spark network/i);
    expect(friendly).not.toMatch(/serverTraceId|idPubKey|query_nodes|clientEnv/);
  });

  it('keeps non-transient validation errors readable without the raw trace suffix', () => {
    expect(isTransientSparkError(new Error('Invalid recovery phrase'))).toBe(false);
    expect(friendlySparkError(new Error('Invalid recovery phrase'))).toBe('Invalid recovery phrase');
    expect(
      friendlySparkError(new Error('Insufficient balance [serverTraceId: t1, clientEnv: x]')),
    ).toBe('Insufficient balance');
  });
});
