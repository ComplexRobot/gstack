/**
 * Hermes keeps only the description's first line in frontmatter
 * (hosts/hermes.ts `descriptionFirstLineOnly` because its skills index shows one
 * line). The lines it drops must move to the top of the rendered body, directly
 * after the generated banner, so the Hermes reader still sees the full
 * description instead of losing it.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const BANNER = '<!-- AUTO-GENERATED from SKILL.md.tmpl — do not edit directly -->\n<!-- Regenerate: bun run gen:skill-docs -->\n';
const temps: string[] = [];
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-hermes-body-'))); temps.push(d); return d; };
afterEach(() => { for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function render(host: 'hermes' | 'codex') {
  const out = path.join(tmp(), 'out');
  const args = [
    path.join(ROOT, 'scripts', 'gen-skill-docs.ts'),
    // --install-root accepts an absolute POSIX-style path; on Windows the
    // checkout path arrives with backslashes and the generator refuses it.
    '--install-root', ROOT.replace(/\\/g, '/'), '--out-dir', out, '--host', host,
  ];
  if (host === 'hermes') args.push('--no-prefix');
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: 180_000 });
  return { r, out };
}

const splitBody = (md: string) => {
  const fmEnd = md.indexOf('\n---', 4);
  return { frontmatter: md.slice(4, fmEnd), body: md.slice(fmEnd + 4).replace(/^\n+/, '') };
};

describe('Hermes description remainder', () => {
  test('the dropped description moves to the body directly after the generated banner', () => {
    const { r, out } = render('hermes');
    expect(r.status, r.stderr).toBe(0);
    const md = fs.readFileSync(path.join(out, '.hermes', 'skills', 'qa', 'SKILL.md'), 'utf8');
    const { frontmatter, body } = splitBody(md);

    const descriptionLine = frontmatter.split('\n').find(l => l.startsWith('description:'))!;
    expect(descriptionLine).toMatch(/^description: "Use for: .+"$/);
    expect(descriptionLine).not.toContain('Covers');

    expect(body.startsWith(BANNER)).toBe(true);
    const afterBanner = body.slice(BANNER.length).replace(/^\n+/, '');
    const firstParagraph = afterBanner.split('\n\n')[0];
    expect(firstParagraph.startsWith('Covers browser/API/CLI/job/worker/webhook bugs')).toBe(true);
    expect(firstParagraph).toContain('Three tiers: Quick (critical/high only)');
    expect(firstParagraph).toContain('(gstack)');
    expect(firstParagraph.endsWith('Voice triggers (speech-to-text aliases): "quality check", "test the app", "run QA".')).toBe(true);
    expect(afterBanner.indexOf('## Shared preamble')).toBeGreaterThan(firstParagraph.length);

    // A multi-line trigger sentence loses its continuation lines from the lead;
    // those lines must still reach the body.
    const planEng = splitBody(fs.readFileSync(path.join(out, '.hermes', 'skills', 'plan-eng-review', 'SKILL.md'), 'utf8')).body;
    expect(planEng).toContain('architecture, data flow, diagrams, edge cases, test coverage and performance.');
    const guard = splitBody(fs.readFileSync(path.join(out, '.hermes', 'skills', 'guard', 'SKILL.md'), 'utf8')).body;
    expect(guard.replace(/\s+/g, ' ')).toContain('Use for maximum safety when touching prod or debugging live systems.');
  }, 180_000);

  test('other hosts keep the block description and add no moved copy', () => {
    const { r, out } = render('codex');
    expect(r.status, r.stderr).toBe(0);
    const md = fs.readFileSync(path.join(out, '.agents', 'skills', 'gstack-qa', 'SKILL.md'), 'utf8');
    const { frontmatter, body } = splitBody(md);
    expect(frontmatter).toContain('description: |');
    expect(frontmatter).toContain('Covers browser/API/CLI/job/worker/webhook bugs');
    expect(body.startsWith(BANNER)).toBe(true);
    expect(body.slice(BANNER.length).replace(/^\n+/, '').startsWith('## Shared preamble')).toBe(true);
  }, 180_000);
});
