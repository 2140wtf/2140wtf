import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { checkFipsAndroidCleartext } from './fipsAndroidCleartext';

const realManifest = readFileSync(
  join(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
  'utf8',
);
const realNetwork = readFileSync(
  join(process.cwd(), 'android/app/src/main/res/xml/network_security_config.xml'),
  'utf8',
);

const manifest = (extra = '') =>
  `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:networkSecurityConfig="@xml/network_security_config"${extra} />
</manifest>`;

const network = (body: string) =>
  `<network-security-config>${body}</network-security-config>`;

describe('FIPS Android cleartext guard', () => {
  it('accepts the shipped manifest and network security config', () => {
    expect(checkFipsAndroidCleartext(realManifest, realNetwork)).toEqual({ accepted: true });
  });

  it('refuses a blanket usesCleartextTraffic enabled flag', () => {
    expect(
      checkFipsAndroidCleartext(manifest(' android:usesCleartextTraffic="true"'), realNetwork),
    ).toEqual({ accepted: false, reason: 'blanket_cleartext' });
  });

  it('requires the manifest to point at the scoped network security config', () => {
    expect(
      checkFipsAndroidCleartext(
        '<manifest><application android:label="x" /></manifest>',
        realNetwork,
      ),
    ).toEqual({ accepted: false, reason: 'missing_network_security_config' });
  });

  it('requires the base config to deny cleartext', () => {
    const baseTrue = network(
      '<base-config cleartextTrafficPermitted="true"></base-config>' +
        '<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="true">fips</domain></domain-config>',
    );
    expect(checkFipsAndroidCleartext(manifest(), baseTrue)).toEqual({
      accepted: false,
      reason: 'base_cleartext_not_denied',
    });
  });

  it('refuses any cleartext exception that reaches outside the mesh', () => {
    const internet = network(
      '<base-config cleartextTrafficPermitted="false" />' +
        '<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="true">fips</domain></domain-config>' +
        '<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="true">example.com</domain></domain-config>',
    );
    expect(checkFipsAndroidCleartext(manifest(), internet)).toEqual({
      accepted: false,
      reason: 'unscoped_cleartext_domain',
    });
  });

  it('refuses lookalike hosts that merely contain fips', () => {
    const lookalike = network(
      '<base-config cleartextTrafficPermitted="false" />' +
        '<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="true">fips.evil.com</domain></domain-config>',
    );
    expect(checkFipsAndroidCleartext(manifest(), lookalike)).toEqual({
      accepted: false,
      reason: 'unscoped_cleartext_domain',
    });
  });

  it('requires a cleartext exception for the mesh domain itself', () => {
    const localhostOnly = network(
      '<base-config cleartextTrafficPermitted="false" />' +
        '<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="true">localhost</domain></domain-config>',
    );
    expect(checkFipsAndroidCleartext(manifest(), localhostOnly)).toEqual({
      accepted: false,
      reason: 'missing_mesh_domain',
    });
  });

  it('accepts a mesh subdomain exception alongside localhost', () => {
    const scoped = network(
      '<base-config cleartextTrafficPermitted="false" />' +
        '<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="true">relay.fips</domain><domain includeSubdomains="true">localhost</domain></domain-config>',
    );
    expect(checkFipsAndroidCleartext(manifest(), scoped)).toEqual({ accepted: true });
  });
});
