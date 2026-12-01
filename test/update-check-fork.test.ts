/**
 * bin/gstack-update-check on a fork checkout: the checkout's `origin` is not the
 * repo the script compares with (GSTACK_REMOTE_REPO). Upstream's VERSION alone
 * decides an upgrade, "up to date" also needs HEAD on origin (local refs only),
 * and the GitHub compare API is never asked. Real git fixtures: a bare
 * upstream.git (plays the compared repo) and a bare fork.git (the checkout's
 * origin), the SHA-pinned raw VERSION and the compare API served from file://
 * fixtures. A git shim on PATH logs every call with a fetch, pull or merge argument,
 * also behind -C (the check never fetches); a curl shim logs every request so "no compare request" is proven,
 * with the non-fork case as the positive control.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const SCRIPT = path.join(ROOT, 'bin', 'gstack-update-check');

interface Fx { root: string; gstack: string; upstream: string; fork: string; state: string; raw: string; compare: string; gitLog: string; curlLog: string; env: Record<string, string> }
let fx: Fx;

function sh(cwd: string, cmd: string, env: Record<string, string> = fx.env): string {
  const r = spawnSync('bash', ['-c', cmd], { cwd, encoding: 'utf8', timeout: 30_000, env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(cmd + ' failed: ' + r.stderr);
  return r.stdout.trim();
}

function run(args: string[] = [], extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env, ...fx.env, GSTACK_DIR: fx.gstack, GSTACK_STATE_DIR: fx.state, GSTACK_REMOTE_REPO: fx.upstream, GSTACK_REMOTE_RAW_BASE: 'file://' + fx.raw, GSTACK_COMPARE_API: 'file://' + fx.compare, GSTACK_UPDATE_CHANNEL: 'main', PATH: path.join(fx.root, 'shim') + ':' + process.env.PATH, ...extra };
  for (const k of ['GSTACK_STATE_ROOT', 'GSTACK_HOME', 'GSTACK_REMOTE_URL']) if (!(k in extra)) delete env[k];
  const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', timeout: 30_000, env });
  return { status: r.status, stdout: (r.stdout ?? '').trim(), stderr: r.stderr ?? '' };
}

/** B: the base commit, the tip of upstream.git's main. */
let baseSha = '';
const tipB = () => baseSha;

const cache = () => fs.readFileSync(path.join(fx.state, 'last-update-check'), 'utf8').split('\n');
const head = () => sh(fx.gstack, 'git rev-parse HEAD');

/** A new local commit on the checkout's main, NOT pushed anywhere. */
function commitLocal(): string {
  sh(fx.gstack, 'echo local >> LOCAL && git add LOCAL && git commit -q -m local');
  return head();
}

function pushFork(): void {
  sh(fx.gstack, 'git push -q origin main');
}

function serveVersion(sha: string, version: string): void {
  fs.mkdirSync(path.join(fx.raw, sha), { recursive: true });
  fs.writeFileSync(path.join(fx.raw, sha, 'VERSION'), version + '\n');
}

/** A commit on upstream.git's main made from a scratch clone (the checkout never fetches it). */
function pushUpstream(): string {
  const clone = path.join(fx.root, 'scratch-' + Math.random().toString(36).slice(2));
  sh(fx.root, 'git clone -q "' + fx.upstream + '" "' + clone + '"');
  sh(clone, 'echo u1 >> UPSTREAM && git add -A && git commit -q -m u1 && git push -q origin HEAD:main');
  const sha = sh(clone, 'git rev-parse HEAD');
  serveVersion(sha, '1.0.0');
  return sha;
}

/** The lines of curl.log that name the compare fixture directory. */
function compareRequests(): string[] {
  if (!fs.existsSync(fx.curlLog)) return [];
  return fs.readFileSync(fx.curlLog, 'utf8').split('\n').filter((l) => l.includes(fx.compare));
}

const MSG = (sha: string, url: string) => 'CHECK_FAILED this fork checkout (' + sha.slice(0, 12) + ') is not on origin (' + url + '): push it, then re-run — update status UNKNOWN, not up-to-date';
const CF = (sha: string, url: string) => 'CHECK_FAILED 1.0.0 ' + url + ' lacks ' + sha.slice(0, 12) + ' unpushed';

beforeEach(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-upd-fork-'));
  const gitconfig = path.join(root, 'gitconfig');
  fs.writeFileSync(gitconfig, '[user]\n\tname = t\n\temail = t@test\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n');
  fx = { root, gstack: path.join(root, 'gstack'), upstream: path.join(root, 'upstream.git'), fork: path.join(root, 'fork.git'), state: path.join(root, 'state'), raw: path.join(root, 'raw'), compare: path.join(root, 'compare'), gitLog: path.join(root, 'git.log'), curlLog: path.join(root, 'curl.log'), env: { GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1', HOME: root } };
  for (const d of [fx.gstack, fx.state, fx.raw, fx.compare, path.join(root, 'shim'), path.join(fx.gstack, 'bin')]) fs.mkdirSync(d, { recursive: true });
  const realGit = sh(root, 'command -v git');
  const realCurl = sh(root, 'command -v curl');
  fs.writeFileSync(path.join(root, 'shim', 'git'), '#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in fetch|pull|merge) echo "git $*" >> "' + fx.gitLog + '"; break;; esac; done\nexec "' + realGit + '" "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'shim', 'curl'), '#!/usr/bin/env bash\necho "$*" >> "' + fx.curlLog + '"\nexec "' + realCurl + '" "$@"\n', { mode: 0o755 });
  for (const name of ['gstack-config', 'gstack-egress-lib.sh', 'gstack-state-root.sh', 'gstack-egress-receipt']) fs.symlinkSync(path.join(ROOT, 'bin', name), path.join(fx.gstack, 'bin', name));
  fs.writeFileSync(path.join(fx.gstack, 'VERSION'), '1.0.0\n');
  fs.writeFileSync(path.join(fx.gstack, '.gitignore'), 'bin/\n');
  sh(root, 'git init -q --bare "' + fx.upstream + '" && git init -q --bare "' + fx.fork + '"');
  sh(fx.gstack, 'git init -q -b main && git add -A && git commit -q -m base && git remote add origin "' + fx.fork + '" && git push -q origin main && git push -q "' + fx.upstream + '" main:refs/heads/main');
  baseSha = head();
  serveVersion(baseSha, '1.0.0');
  sh(fx.gstack, 'echo fork >> FORK && git add FORK && git commit -q -m fork && git push -q origin main');
});
afterEach(() => {
  expect(fs.existsSync(fx.gitLog) ? fs.readFileSync(fx.gitLog, 'utf8') : '').toBe('');
  fs.rmSync(fx.root, { recursive: true, force: true });
});

describe('fork mode: upstream VERSION decides, HEAD must be on origin', () => {
  test("pushed fork HEAD at upstream's VERSION is up to date without a compare request", () => {
    expect(run().stdout).toBe('');
    expect(cache()).toEqual(['UP_TO_DATE 1.0.0', 'IDENTITY head=' + head() + ' remote=' + tipB() + ' upstream=' + fx.upstream, '']);
    expect(compareRequests()).toEqual([]);
  });

  test('pushed fork HEAD that diverged from upstream at the same VERSION is up to date', () => {
    const u1 = pushUpstream();
    expect(run().stdout).toBe('');
    expect(cache()[0]).toBe('UP_TO_DATE 1.0.0');
    expect(cache()[1]).toContain('remote=' + u1);
    expect(compareRequests()).toEqual([]);
  });

  test('unpushed fork HEAD is CHECK_FAILED, --force says push it, and after the push --force is silent', () => {
    const b = tipB();
    const f2 = commitLocal();
    expect(run().stdout).toBe('');
    expect(cache()[0]).toBe(CF(f2, fx.fork));
    expect(cache()[1]).toBe('IDENTITY head=' + f2 + ' remote=' + b + ' upstream=' + fx.upstream);
    expect(run(['--force']).stdout).toBe(MSG(f2, fx.fork));
    pushFork();
    expect(run().stdout).toBe('');
    expect(cache()[0]).toStartWith('CHECK_FAILED 1.0.0 ');
    expect(run(['--force']).stdout).toBe('');
    expect(cache()[0]).toBe('UP_TO_DATE 1.0.0');
    expect(compareRequests()).toEqual([]);
  });

  test('the git shim sees a fetch behind -C', () => {
    const r = spawnSync('git', ['-C', fx.gstack, 'fetch', '--dry-run', 'origin'], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, ...fx.env, PATH: path.join(fx.root, 'shim') + ':' + process.env.PATH } });
    expect(r.status).toBe(0);
    expect(fs.readFileSync(fx.gitLog, 'utf8')).toContain('fetch');
    fs.rmSync(fx.gitLog);
  });

  test('a failing version sort prints the crashed line, never up to date', () => {
    const realSort = sh(fx.root, 'command -v sort');
    fs.writeFileSync(path.join(fx.root, 'shim', 'sort'), '#!/usr/bin/env bash\nfor a in "$@"; do [ "$a" = "-V" ] && exit 1; done\nexec "' + realSort + '" "$@"\n', { mode: 0o755 });
    serveVersion(tipB(), '1.0.1');
    expect(run().stdout).toStartWith('CHECK_FAILED gstack-update-check crashed');
    const f = path.join(fx.state, 'last-update-check');
    if (fs.existsSync(f)) expect(fs.readFileSync(f, 'utf8').split('\n')[0]).not.toStartWith('UP_TO_DATE');
  });

  test('upstream VERSION higher prints UPGRADE_AVAILABLE whether HEAD is pushed or not', () => {
    const line = 'UPGRADE_AVAILABLE 1.0.0 1.0.1';
    serveVersion(tipB(), '1.0.1');
    expect(run().stdout).toBe(line);
    commitLocal();
    expect(run().stdout).toBe(line);
    expect(cache()[0]).toBe(line);
  });

  test('upstream VERSION lower: pushed is up to date, unpushed is CHECK_FAILED', () => {
    serveVersion(tipB(), '0.9.0');
    expect(run().stdout).toBe('');
    expect(cache()[0]).toBe('UP_TO_DATE 1.0.0');
    const f2 = commitLocal();
    expect(run().stdout).toBe('');
    expect(cache()[0]).toBe(CF(f2, fx.fork));
    expect(run(['--force']).stdout).toBe(MSG(f2, fx.fork));
    expect(compareRequests()).toEqual([]);
  });

  test('GSTACK_REMOTE_URL (no channel SHA): the push gate still applies', () => {
    const versionFile = path.join(fx.root, 'remote-version');
    fs.writeFileSync(versionFile, '1.0.0\n');
    const url = { GSTACK_REMOTE_URL: 'file://' + versionFile };
    const f2 = commitLocal();
    expect(run([], url).stdout).toBe('');
    expect(cache()[0]).toBe(CF(f2, fx.fork));
    expect(cache()[1]).toBe('IDENTITY head=' + f2 + ' remote=none upstream=file://' + versionFile);
    pushFork();
    expect(run(['--force'], url).stdout).toBe('');
    expect(cache()[0]).toBe('UP_TO_DATE 1.0.0');
  });

  /** GSTACK_REMOTE_REPO names GitHub (never contacted: GSTACK_REMOTE_URL skips ls-remote). */
  function githubEnv(): Record<string, string> {
    const versionFile = path.join(fx.root, 'remote-version');
    fs.writeFileSync(versionFile, '1.0.0\n');
    return { GSTACK_REMOTE_REPO: 'https://github.com/garrytan/gstack.git', GSTACK_REMOTE_URL: 'file://' + versionFile };
  }

  test('origin spellings of the compared repo are not a fork', () => {
    commitLocal();
    const env = githubEnv();
    const spellings = [
      'https://github.com/garrytan/gstack.git',
      'https://github.com/garrytan/gstack',
      'https://github.com/garrytan/gstack/',
      'https://x-access-token:' + 'abc123tok' + '@github.com/garrytan/gstack.git',
      'git@github.com:garrytan/gstack.git',
      'ssh://git@github.com/garrytan/gstack.git',
      'HTTPS://GitHub.com/GarryTan/GStack.git',
    ];
    for (const v of spellings) {
      sh(fx.gstack, "git remote set-url origin '" + v + "'");
      const r = run(['--force'], env);
      expect([v, r.stdout, cache()[0]]).toEqual([v, '', 'UP_TO_DATE 1.0.0']);
    }
  });

  test('a different owner or repo name is a fork', () => {
    commitLocal();
    const env = githubEnv();
    for (const v of ['https://github.com/ComplexRobot/gstack.git', 'https://github.com/garrytan/gstack-fork.git']) {
      sh(fx.gstack, "git remote set-url origin '" + v + "'");
      const f = head();
      expect(run(['--force'], env).stdout).toBe(MSG(f, v));
      expect(cache()[0]).toBe(CF(f, v));
    }
  });

  test('no origin remote is not a fork and prints nothing', () => {
    commitLocal();
    sh(fx.gstack, 'git remote remove origin');
    const env = githubEnv();
    const r1 = run([], env);
    const r2 = run(['--force'], env);
    for (const r of [r1, r2]) {
      expect(r.status).toBe(0);
      expect(r.stdout).toBe('');
      expect(r.stdout).not.toContain('CHECK_FAILED');
    }
    expect(cache()[0]).toBe('UP_TO_DATE 1.0.0');
  });

  test("the origin URL's credentials never reach the cache or the message", () => {
    commitLocal();
    const env = githubEnv();
    const secret = 's3cret';
    sh(fx.gstack, "git remote set-url origin '" + 'https://user:' + secret + '@github.com/ComplexRobot/gstack.git' + "'");
    const clean = 'https://github.com/ComplexRobot/gstack.git';
    const r = run(['--force'], env);
    expect(r.stdout).toBe(MSG(head(), clean));
    expect(cache()[0]).toBe(CF(head(), clean));
    expect(r.stdout).not.toContain(secret);
    expect(fs.readFileSync(path.join(fx.state, 'last-update-check'), 'utf8')).not.toContain(secret);
  });

  test('a non-fork checkout still asks the compare API', () => {
    serveVersion(head(), '1.0.0');
    commitLocal();
    const r = run([], { GSTACK_REMOTE_REPO: fx.fork });
    expect(r.stdout).toBe('');
    expect(cache()[0]).toMatch(/^CHECK_FAILED 1\.0\.0 file:\/\/.*\/compare\/[0-9a-f]{12}\.\.\.[0-9a-f]{12} unreadable$/);
    expect(compareRequests().length).toBeGreaterThan(0);
  });

  test("fork HEAD that equals upstream's tip but is not on origin is CHECK_FAILED", () => {
    const f2 = commitLocal();
    sh(fx.gstack, 'git push -q "' + fx.upstream + '" main:refs/heads/main');
    serveVersion(f2, '1.0.0');
    expect(run().stdout).toBe('');
    expect(cache()[0]).toBe(CF(f2, fx.fork));
    expect(run(['--force']).stdout).toBe(MSG(f2, fx.fork));
    expect(cache()[0]).toBe(CF(f2, fx.fork));
  });

  test('--force with a higher upstream VERSION and an unpushed HEAD prints only UPGRADE_AVAILABLE', () => {
    serveVersion(tipB(), '1.0.1');
    commitLocal();
    const r = run(['--force']);
    expect(r.stdout).toBe('UPGRADE_AVAILABLE 1.0.0 1.0.1');
    expect(r.stdout.split('\n')).toHaveLength(1);
    expect(cache()[0]).toBe('UPGRADE_AVAILABLE 1.0.0 1.0.1');
  });

  test('detached HEAD at a pushed commit is up to date', () => {
    sh(fx.gstack, 'git checkout -q --detach');
    expect(run().stdout).toBe('');
    expect(cache()[0]).toBe('UP_TO_DATE 1.0.0');
  });
});
