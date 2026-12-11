import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Unknown paths and shared tooling are checked conservatively.
export function apiAffected(paths) {
  return paths.some((file) => {
    const path = file.replaceAll('\\', '/');
    return !(
      path.startsWith('docs/') ||
      /^apps\/(admin|restaurant|delivery)\//.test(path) ||
      /^packages\/(portal|brand)\//.test(path) ||
      path === 'AKEELA-DB-Design.md' ||
      path === 'AKEELA-Flows.md' ||
      path === 'README.md' ||
      path.startsWith('bruno/')
    );
  });
}
export function frontendsAffected(paths) {
  return (
    apiAffected(paths) ||
    paths.some((file) => {
      const normalized = file.replaceAll('\\', '/');
      return (
        (/^apps\/(admin|restaurant|delivery)\//.test(normalized) ||
          /^packages\/(portal|brand)\//.test(normalized)) &&
        !normalized.endsWith('.md')
      );
    })
  );
}
export function runtimeChanged(paths) {
  return paths.some((file) => {
    const path = file.replaceAll('\\', '/');
    return !(
      path.startsWith('docs/') ||
      /^AKEELA-[^/]+\.md$/.test(path) ||
      path === 'README.md' ||
      path === 'AGENTS.md' ||
      path.startsWith('bruno/') ||
      path.endsWith('.md')
    );
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const base = process.env.BASE_SHA ?? '';
  const head = process.env.HEAD_SHA ?? 'HEAD';
  let affected = true;
  let frontends = true;
  let runtime = true;
  if (/^[a-f0-9]{40}$/.test(base) && !/^0+$/.test(base)) {
    try {
      const files = execFileSync(
        'git',
        ['diff', '--name-only', '-z', base, head],
        {
          encoding: 'utf8',
        },
      )
        .split('\0')
        .filter(Boolean);
      affected = apiAffected(files);
      frontends = frontendsAffected(files);
      runtime = runtimeChanged(files);
    } catch {
      // Missing history must never silently skip API validation/publication.
      affected = true;
      frontends = true;
      runtime = true;
    }
  }
  const result = `api=${affected}\nfrontends=${frontends}\nruntime=${runtime}\n`;
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, result);
  process.stdout.write(result);
}
