/**
 * Hermes skill names in the render itself: `gen-skill-docs --host hermes` keeps
 * gstack- names, `--no-prefix` installs each skill under its own folder name
 * (the always-prefixed five keep gstack-), and every other host refuses the
 * flag. The harness side of the same choice lives in test/harness-register.test.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const temps: string[] = [];
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-hermes-prefix-'))); temps.push(d); return d; };
afterEach(() => { for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** Render one host into a scratch output root; returns the output root and the host's skills folder. */
function render(args: string[], out = path.join(tmp(), 'out')) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-skill-docs.ts'), '--install-root', ROOT, '--out-dir', out, ...args],
    { cwd: ROOT, encoding: 'utf8', timeout: 180_000 });
  return { r, out, skills: path.join(out, '.hermes', 'skills') };
}

const mds = (dir: string): string[] => fs.existsSync(dir)
  ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name === 'SKILL.md').map(e => path.join(e.parentPath, e.name)).sort()
  : [];

describe('gen-skill-docs --host hermes and skill names', () => {
  test('--no-prefix installs short folders, name === directory, keeps the always-prefixed five and autoplan\'s sibling', () => {
    const { r, skills } = render(['--host', 'hermes', '--no-prefix']);
    expect(r.status, r.stderr).toBe(0);
    for (const name of ['review', 'autoplan', 'qa']) expect(fs.existsSync(path.join(skills, name, 'SKILL.md')), name).toBe(true);
    expect(fs.existsSync(path.join(skills, 'gstack-review'))).toBe(false);
    expect(fs.existsSync(path.join(skills, 'gstack-autoplan'))).toBe(false);
    for (const name of ['gstack', 'gstack-ship', 'gstack-upgrade', 'gstack-codex', 'gstack-claude-code']) {
      expect(fs.existsSync(path.join(skills, name, 'SKILL.md')), name).toBe(true);
    }
    expect(fs.existsSync(path.join(skills, 'autoplan', 'plan-eng-review.md'))).toBe(true);
    const rendered = mds(skills);
    expect(rendered.length).toBeGreaterThan(50);
    for (const md of rendered) expect(fs.readFileSync(md, 'utf8'), md).toMatch(new RegExp('^---\\nname: ' + path.basename(path.dirname(md)) + '\\n'));
    const review = fs.readFileSync(path.join(skills, 'review', 'SKILL.md'), 'utf8');
    expect(review).toContain('../qa/sections/');
    expect(review).not.toContain('../gstack-qa/');
  }, 180_000);

  test('without --no-prefix the Hermes render is unchanged: gstack- folders, no short review', () => {
    const { r, skills } = render(['--host', 'hermes']);
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(path.join(skills, 'gstack-review', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(skills, 'review'))).toBe(false);
  }, 180_000);

  test('--no-prefix is refused for every host but Hermes', () => {
    for (const host of ['openclaw', 'codex', 'factory', 'gemini', 'agy', 'all']) {
      const { r } = render(['--host', host, '--no-prefix']);
      expect(r.status, host).not.toBe(0);
      expect(r.stderr, host).toContain('--no-prefix');
    }
  }, 120_000);
});
