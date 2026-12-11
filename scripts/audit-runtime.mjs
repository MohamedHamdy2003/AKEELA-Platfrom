import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function reviewAudit(report) {
  if (!report.vulnerabilities || !report.metadata || report.error)
    throw new Error('Invalid npm audit report; refusing to pass.');
  const findings = new Map();
  for (const vulnerability of Object.values(report.vulnerabilities)) {
    for (const source of vulnerability.via) {
      if (typeof source === 'string') {
        if (!report.vulnerabilities[source])
          throw new Error('Unresolved audit dependency.');
        continue;
      }
      if (['moderate', 'high', 'critical'].includes(source.severity))
        findings.set(source.url, source);
    }
  }
  return {
    blocked: [...findings.values()],
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (!process.env.npm_execpath)
      throw new Error('Run npm run audit:runtime.');
    const result = spawnSync(
      process.execPath,
      [process.env.npm_execpath, 'audit', '--omit=dev', '--json'],
      { encoding: 'utf8', timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
    );
    if (result.error || result.signal)
      throw new Error(
        `npm audit did not complete: ${result.error?.message ?? result.signal}`,
      );
    const review = reviewAudit(JSON.parse(result.stdout));
    for (const finding of review.blocked)
      console.error(`${finding.severity}: ${finding.name} ${finding.url}`);
    if (review.blocked.length) process.exitCode = 1;
    else
      console.log(
        'Runtime audit passed; no moderate, high, or critical advisories.',
      );
  } catch (error) {
    console.error(
      `Runtime audit failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
