/**
 * FIPS Android cleartext guard.
 *
 * FIPS mesh relays are cleartext WebSockets, so the Android build needs a
 * platform cleartext exception — but the handoff rule is strict: the exception
 * stays scoped to `.fips` (and localhost for dev relays), and the app must
 * never set a blanket `usesCleartextTraffic`. The APK manifest therefore
 * points at a network security config whose base policy denies cleartext and
 * whose only cleartext-permitted domains are mesh-scoped.
 *
 * This module checks that pair of XML documents directly, so a future manifest
 * or config edit that widens cleartext fails a unit test instead of shipping.
 */

export type FipsAndroidCleartextRefusal =
  | 'missing_network_security_config'
  | 'blanket_cleartext'
  | 'base_cleartext_not_denied'
  | 'unscoped_cleartext_domain'
  | 'missing_mesh_domain';

export type FipsAndroidCleartextDecision =
  | { accepted: true }
  | { accepted: false; reason: FipsAndroidCleartextRefusal };

const CLEAR_TRUE = /cleartextTrafficPermitted\s*=\s*["']true["']/i;
const CLEAR_FALSE = /cleartextTrafficPermitted\s*=\s*["']false["']/i;

function isAllowedCleartextDomain(domain: string): boolean {
  return (
    domain === 'fips' ||
    domain.endsWith('.fips') ||
    domain === 'localhost' ||
    domain.endsWith('.localhost')
  );
}

function isMeshDomain(domain: string): boolean {
  return domain === 'fips' || domain.endsWith('.fips');
}

/** Check the Android manifest + network security config keep cleartext scoped. */
export function checkFipsAndroidCleartext(
  manifestXml: string,
  networkSecurityXml: string,
): FipsAndroidCleartextDecision {
  if (
    !/android:networkSecurityConfig\s*=\s*["']@xml\/network_security_config["']/.test(manifestXml)
  ) {
    return { accepted: false, reason: 'missing_network_security_config' };
  }
  if (/usesCleartextTraffic\s*=\s*["']true["']/i.test(manifestXml)) {
    return { accepted: false, reason: 'blanket_cleartext' };
  }

  const baseTag = networkSecurityXml.match(/<base-config\b[^>]*>/i)?.[0];
  if (!baseTag || !CLEAR_FALSE.test(baseTag)) {
    return { accepted: false, reason: 'base_cleartext_not_denied' };
  }

  let meshDomainPresent = false;
  const domainConfigs = networkSecurityXml.matchAll(
    /<domain-config\b([^>]*)>([\s\S]*?)<\/domain-config>/gi,
  );
  for (const [, attrs, body] of domainConfigs) {
    if (!CLEAR_TRUE.test(attrs)) continue;
    const domains = [...body.matchAll(/<domain\b[^>]*>([\s\S]*?)<\/domain>/gi)].map((m) =>
      m[1].trim().toLowerCase().replace(/\.$/, ''),
    );
    if (domains.length === 0) return { accepted: false, reason: 'unscoped_cleartext_domain' };
    for (const domain of domains) {
      if (!isAllowedCleartextDomain(domain)) {
        return { accepted: false, reason: 'unscoped_cleartext_domain' };
      }
      if (isMeshDomain(domain)) meshDomainPresent = true;
    }
  }

  if (!meshDomainPresent) return { accepted: false, reason: 'missing_mesh_domain' };
  return { accepted: true };
}
