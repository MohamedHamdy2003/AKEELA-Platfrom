import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewAudit } from './audit-runtime.mjs';
const highAdvisory = {
  name: 'example-pkg',
  severity: 'high',
  url: 'https://github.com/advisories/GHSA-example',
};
const lowAdvisory = {
  name: 'example-low',
  severity: 'low',
  url: 'https://github.com/advisories/GHSA-low',
};
const report = (via) => ({
  metadata: {},
  vulnerabilities: { example: { via }, parent: { via: ['example'] } },
});
test('runtime audit blocks moderate/high/critical advisories and rejects corrupt reports', () => {
  assert.equal(reviewAudit(report([highAdvisory])).blocked.length, 1);
  assert.equal(reviewAudit(report([lowAdvisory])).blocked.length, 0);
  assert.equal(reviewAudit(report([])).blocked.length, 0);
  assert.throws(() => reviewAudit({ error: 'network error' }));
  assert.throws(() =>
    reviewAudit({ metadata: {}, vulnerabilities: { a: { via: ['missing'] } } }),
  );
});
