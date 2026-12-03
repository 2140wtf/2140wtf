import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  courtAuditChainId,
  courtAuditSigners,
  courtEscalationKind,
} from './courtLaneConfig';

const PK_A = 'a'.repeat(64);
const PK_B = 'b'.repeat(64);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('courtEscalationKind', () => {
  it('is null when the build has no contract for it', () => {
    expect(courtEscalationKind()).toBeNull();
    vi.stubEnv('VITE_FUND_COURT_ESCALATION_KIND', '');
    expect(courtEscalationKind()).toBeNull();
    vi.stubEnv('VITE_FUND_COURT_ESCALATION_KIND', '   ');
    expect(courtEscalationKind()).toBeNull();
  });

  it('accepts a positive integer and trims it', () => {
    vi.stubEnv('VITE_FUND_COURT_ESCALATION_KIND', '39020');
    expect(courtEscalationKind()).toBe(39020);
    vi.stubEnv('VITE_FUND_COURT_ESCALATION_KIND', ' 39020 ');
    expect(courtEscalationKind()).toBe(39020);
  });

  it('refuses zero, negatives, fractions and non-numeric values', () => {
    for (const bad of ['0', '-1', '1.5', 'abc', '39 020', '0x10', '+7']) {
      vi.stubEnv('VITE_FUND_COURT_ESCALATION_KIND', bad);
      expect(courtEscalationKind(), bad).toBeNull();
    }
  });

  it('refuses a number outside the safe-integer range', () => {
    vi.stubEnv('VITE_FUND_COURT_ESCALATION_KIND', '99999999999999999999');
    expect(courtEscalationKind()).toBeNull();
  });
});

describe('courtAuditSigners', () => {
  it('is empty when unset or blank', () => {
    expect(courtAuditSigners()).toEqual([]);
    vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', ' , , ');
    expect(courtAuditSigners()).toEqual([]);
  });

  it('lowercases, trims, de-duplicates and keeps only 64-hex entries', () => {
    vi.stubEnv(
      'VITE_FUND_COURT_AUDIT_PUBKEYS',
      ` ${PK_A.toUpperCase()} ,not-a-key, ${PK_B}, ${PK_A} , ${'c'.repeat(63)} `,
    );
    expect(courtAuditSigners()).toEqual([PK_A, PK_B]);
  });

  it('never returns a duplicate signer', () => {
    vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', `${PK_A},${PK_A}`);
    expect(courtAuditSigners()).toEqual([PK_A]);
  });
});

describe('courtAuditChainId', () => {
  it('is undefined when unset, blank or malformed', () => {
    expect(courtAuditChainId()).toBeUndefined();
    vi.stubEnv('VITE_FUND_COURT_AUDIT_CHAIN_ID', '  ');
    expect(courtAuditChainId()).toBeUndefined();
    vi.stubEnv('VITE_FUND_COURT_AUDIT_CHAIN_ID', 'deadbeef');
    expect(courtAuditChainId()).toBeUndefined();
    vi.stubEnv('VITE_FUND_COURT_AUDIT_CHAIN_ID', `${'A'.repeat(63)}Z`);
    expect(courtAuditChainId()).toBeUndefined();
  });

  it('normalises a valid 32-byte hex id to lowercase', () => {
    vi.stubEnv('VITE_FUND_COURT_AUDIT_CHAIN_ID', 'A'.repeat(64));
    expect(courtAuditChainId()).toBe('a'.repeat(64));
  });
});
