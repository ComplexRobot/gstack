/**
 * Hermes keeps only the description's first line in frontmatter
 * (hosts/hermes.ts `descriptionFirstLineOnly` because its skills index shows one
 * line). The rest of the description must move to the top of the rendered body,
 * directly after the generated banner, so the Hermes reader still sees it. A
 * prose-first description keeps its opening line in that body; only a first line
 * that is itself a trigger sentence is left out.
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
    // No --install-root: it accepts only a POSIX absolute path, and the
    // assertions here do not depend on the install location.
    '--out-dir', out, '--host', host,
  ];
  if (host === 'hermes') args.push('--no-prefix');
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: 180_000 });
  return { r, out };
}

const splitBody = (md: string) => {
  const fmEnd = md.indexOf('\n---', 4);
  return { frontmatter: md.slice(4, fmEnd), body: md.slice(fmEnd + 4).replace(/^\n+/, '') };
};

// The generator's own script imports these from the checkout it sits in; a
// disposable source tree renders a template the catalog does not have (a skill
// with no `triggers:` list) through the real CLI.
function renderFixture(skills: Record<string, string>) {
  const src = tmp();
  // Copies, never symlinks: windows-latest has no Developer Mode, so a symlink
  // here throws EPERM and fails the curated Windows lane before any assertion.
  // Whole directories, because the generator's relative imports reach into
  // scripts/, lib/, hosts/ and browse/src.
  for (const dir of ['scripts', 'hosts', 'lib', 'browse/src']) fs.cpSync(path.join(ROOT, dir), path.join(src, dir), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'VERSION'), path.join(src, 'VERSION'));
  for (const [name, tmpl] of Object.entries(skills)) {
    fs.mkdirSync(path.join(src, name), { recursive: true });
    fs.writeFileSync(path.join(src, name, 'SKILL.md.tmpl'), tmpl);
  }
  const out = path.join(src, 'out');
  const r = spawnSync(process.execPath, [path.join(src, 'scripts', 'gen-skill-docs.ts'), '--out-dir', out, '--host', 'hermes', '--no-prefix'],
    { cwd: src, encoding: 'utf8', timeout: 180_000 });
  return { r, out };
}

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

    // A prose-first description keeps its opening line: the trigger-list lead
    // sits in frontmatter and does not replace the prose.
    const diagram = splitBody(fs.readFileSync(path.join(out, '.hermes', 'skills', 'diagram', 'SKILL.md'), 'utf8')).body;
    expect(diagram.replace(/\s+/g, ' ')).toContain('Turn an English description (or mermaid source) into a diagram triplet:');
    const router = splitBody(fs.readFileSync(path.join(out, '.hermes', 'skills', 'gstack', 'SKILL.md'), 'utf8')).body;
    expect(router.replace(/\s+/g, ' ')).toContain('Picks the gstack skill that fits a request');

    // Generated by /gstack-ship coverage audit
    // Value: protects=a prose-first Hermes description reaches the body whole, its opening line through its last
    //   line and (gstack) tag, not just line one;
    //   fails_when=the moved remainder is cut to the first line or built from the trigger-led variant that strips
    //   the description's trigger sentence;
    //   why_new=the assertions above check only each description's opening line, so a lost tail stays green;
    //   seam=none;
    //   no_claim=Hermes's display beyond the rendered SKILL.md (render only; real catalog templates)
    expect(diagram.replace(/\s+/g, ' ')).toContain('flowchart", "diagram this", or "visualize this flow". (gstack)');
    expect(router.replace(/\s+/g, ' ')).toContain('skill, or ask "which gstack skill fits this?". (gstack)');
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

  // Generated by /gstack-ship coverage audit
  // Value: protects=a Hermes skill with no triggers list keeps a trigger-first opening line in its body, and a
  //   short one-line description is not copied there twice;
  //   fails_when=the drop-first-line decision ignores whether the lead came from the triggers list, so a
  //   no-triggers skill loses line one again;
  //   why_new=no shipped skill lacks triggers, so every catalog render takes the triggers branch;
  //   seam=none;
  //   no_claim=user-authored skills beyond these fixture templates (real generator CLI)
  test('a skill with no triggers keeps its opening line; a short one-line description is not repeated', () => {
    const { r, out } = renderFixture({
      ponytail: '---\nname: ponytail\ndescription: |\n  Use when you polish a pony.\n  Second line about ponies.\n---\n\n## Steps\n\nDo the thing.\n',
      tiny: '---\nname: tiny\ndescription: Tiny fixture skill.\n---\n\n## Steps\n\nDo the tiny thing.\n',
    });
    expect(r.status, r.stderr).toBe(0);
    const pony = splitBody(fs.readFileSync(path.join(out, '.hermes', 'skills', 'ponytail', 'SKILL.md'), 'utf8'));
    expect(pony.frontmatter.split('\n').find(l => l.startsWith('description:'))).toBe('description: Use when you polish a pony.');
    expect(pony.body.slice(BANNER.length).replace(/^\n+/, '').startsWith('Use when you polish a pony.\nSecond line about ponies.')).toBe(true);
    // Nothing after the lead to move: the body must not repeat the description.
    const tiny = splitBody(fs.readFileSync(path.join(out, '.hermes', 'skills', 'tiny', 'SKILL.md'), 'utf8'));
    expect(tiny.body).not.toContain('Tiny fixture skill.');
  }, 180_000);
});
