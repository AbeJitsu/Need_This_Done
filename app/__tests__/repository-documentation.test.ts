import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_ROOT = resolve(__dirname, '..');
const ROOT = resolve(APP_ROOT, '..');

const retainedMarkdown = [
  'AGENTS.md',
  'README.md',
  'ROADMAP.md',
  'app/AGENTS.md',
  'app/lib/AGENTS.md',
  'bridge/README.md',
  'docs/BUILD_PROGRESS_MAP.md',
  'docs/CALMER_HOME_SERVICES_PLAN.md',
  'docs/COMMUNICATION_FRAMEWORKS.md',
  'docs/PROJECT_STATUS.md',
  'docs/PUBLIC_LANGUAGE_AUDIT.md',
  'docs/RELEASE_EVIDENCE.md',
  'docs/TEST_STRATEGY.md',
  'docs/github-push-test.md',
  'docs/launch/LAUNCH_CHECKLIST.md',
  'docs/launch/PRIVATE_PHONE_WALKTHROUGH.md',
  'docs/plans/2026-09-04-emotion-first-public-journey.md',
  'supabase/AGENTS.md',
  'supabase/README.md',
];

function source(path: string) {
  return readFileSync(resolve(ROOT, path), 'utf8');
}

function trackedMarkdown() {
  return execFileSync('git', ['ls-files', '*.md'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean)
    .sort();
}

describe('current repository documentation', () => {
  it('keeps only the current operating record tracked', () => {
    expect(trackedMarkdown()).toEqual(retainedMarkdown);
  });

  it('keeps the README as the CALMER product and operating vision', () => {
    expect(source('README.md')).toContain(
      'into CALMER Home Services',
    );
    expect(source('ROADMAP.md')).toContain('README.md#active-direction--2026-12-02');
    expect(source('ROADMAP.md')).toContain('## Build checklist');
    expect(source('docs/CALMER_HOME_SERVICES_PLAN.md')).toContain('Do not maintain a separate plan here.');
    expect(source('ROADMAP.md')).not.toContain('## The assistant vision');
  });

  it('preserves the paused public system and the private operations boundary', () => {
    expect(source('README.md')).toContain(
      'The public [`/system` background](app/app/system/page.tsx)',
    );
    expect(source('README.md')).toContain('Internal proof and operational status are rendered only in the authenticated operator workspace');
    expect(source('ROADMAP.md')).toContain('| /system | Archive paused assistant explanation.');
    expect(source('ROADMAP.md')).toContain('No new public route may reach legacy agent execution');
    expect(source('ROADMAP.md')).toContain('(docs/RELEASE_EVIDENCE.md)');
  });

  it('keeps agent instructions focused on canonical sources and stable boundaries', () => {
    const instructions = source('AGENTS.md');

    expect(instructions).toContain('canonical product and operating vision');
    expect(instructions).not.toContain('Website Fix: a $500');
    expect(instructions).not.toContain('Managed Automation: a proposal-based 30-day pilot');
  });
});
