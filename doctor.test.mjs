import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';

function fixture(t) {
  const home = mkdtempSync(join(process.cwd(), '.doctor-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const profile = join(home, '.copilot');
  const bin = join(home, 'bin');
  const env = {
    HOME: home, USERPROFILE: home, PATH: bin, SYSTEMROOT: process.env.SYSTEMROOT,
    GIT_CONFIG_GLOBAL: join(home, 'empty.gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
  };
  function put(path, value = '') {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value, { mode: 0o755 });
  }
  function snapshot() {
    return readdirSync(home, { recursive: true }).sort().map((name) => {
      const path = join(home, name);
      const stat = statSync(path);
      return [name, stat.mtimeMs, stat.isFile() && readFileSync(path)];
    });
  }
  function run(args = [], options = {}) {
    const before = snapshot();
    const result = spawnSync(process.execPath, [...(options.node ?? []), options.script ?? 'doctor.mjs', ...args],
      { env: { ...env, ...options.env }, encoding: 'utf8' });
    assert.deepEqual(snapshot(), before, 'diagnostics or preview modified the fixture');
    if (!options.allowStderr) assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /PRIVATE|machine-only-name/);
    return result;
  }
  return { home, profile, bin, put, run, env };
}

test('missing CLI and tools do not block independent checks or reveal profile values', (t) => {
  const { profile, put, run } = fixture(t);
  put(join(profile, 'repos', 'engineering-standards', 'README.md'));
  put(join(profile, 'copilot-instructions.md'), 'PRIVATE custom instructions');
  put(join(profile, 'config.json'), '// Header\n{"installedPlugins":[{"name":"svelte","enabled":true}]}');
  put(join(profile, 'settings.json'), '{"enabledPlugins":{"svelte":false}}');
  put(join(profile, 'mcp-config.json'), JSON.stringify({ mcpServers: {
    github: { url: 'PRIVATE' }, playwright: { disabled: true },
    codegraph: { command: 'npx', args: ['-y', '@colbymchenry/codegraph@1.5.10', 'PRIVATE'] },
    'dev.svelte/mcp': { command: 'npx', args: ['-y', '@sveltejs/mcp@0.1.100'] },
  } }));
  put(join(profile, 'skills', 'watch-video', 'SKILL.md'));
  put(join(profile, 'skills', 'finish-dev', 'SKILL.md'));
  const { status, stdout } = run();
  assert.equal(status, 1);
  assert.match(stdout, /MISSING.*copilot on PATH.*bundled/);
  assert.match(stdout, /OK.*~\/\.copilot\/repos\/engineering-standards/);
  assert.match(stdout, /DRIFT.*Global instructions/);
  assert.match(stdout, /DISABLED.*Plugin svelte/);
  assert.match(stdout, /MISSING.*Plugin visual-pr/);
  assert.match(stdout, /DISABLED.*MCP playwright/);
  assert.match(stdout, /MISSING.*MCP chrome-devtools/);
  assert.match(stdout, /OUTDATED.*codegraph/);
  assert.match(stdout, /DRIFT.*dev.svelte/);
  assert.doesNotMatch(stdout, /OUTDATED.*dev.svelte/);
  assert.match(stdout, /finish-dev.*create-pr/);
  assert.match(stdout, /Missing Python/);
  assert.match(stdout, /local frames.*ffmpeg, ffprobe/);
  assert.match(stdout, /links.*yt-dlp/);
});

test('malformed inventories are unverified, not missing; explicit standards render across line endings', (t) => {
  const { home, profile, put, run } = fixture(t);
  const standards = join(home, 'other standards');
  put(join(standards, 'README.md'));
  put(join(profile, 'config.json'), '{"PRIVATE":');
  put(join(profile, 'mcp-config.json'), '{"mcpServers":["PRIVATE"]}');
  put(join(profile, 'copilot-instructions.md'), readFileSync('copilot-instructions.md', 'utf8')
    .replace('{{STANDARDS_README}}', '~/other standards/README.md').replace(/\r?\n/g, '\r\n'));
  const { stdout } = run([`--standards=${standards}`]);
  assert.match(stdout, /OK.*Global instructions/);
  assert.match(stdout, /UNVERIFIED.*config.json/);
  assert.match(stdout, /UNVERIFIED.*MCP inventory/);
  assert.doesNotMatch(stdout, /MISSING.*(Plugin|MCP)/);
});

test('local Git revisions and tracked edits are distinct from live freshness and machine-only skills', (t) => {
  const { profile, put, env, run } = fixture(t);
  const root = join(profile, 'skills');
  put(join(root, 'task', 'SKILL.md'), 'original');
  put(join(root, 'task', 'scripts', 'helper.py'));
  put(join(root, 'other', 'SKILL.md'));
  const git = (...args) => execFileSync('git', args, {
    cwd: root, env: { ...env, PATH: process.env.PATH }, encoding: 'utf8',
  }).trim();
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
  const head = git('rev-parse', 'HEAD');
  git('branch', 'cached');
  git('branch', '--set-upstream-to=cached');
  put(join(root, 'task', 'SKILL.md'), 'PRIVATE tracked edit');
  rmSync(join(root, 'task', 'scripts', 'helper.py'));
  rmSync(join(root, 'other', 'SKILL.md'));
  put(join(root, 'machine-only-name', 'SKILL.md'));
  const options = {
    env: { PATH: process.env.PATH, GIT_TRACE: join(root, 'unexpected-trace') },
    node: intercept(`
      const spawn = cp.spawnSync;
      cp.spawnSync = (command, args, options) => {
        if (/python3?(\\.exe)?$/i.test(command)) return { status: 1 };
        if (!/git(\\.exe)?$/i.test(command) || options.env.GIT_ALLOW_PROTOCOL !== '') throw Error('unexpected probe');
        return spawn(command, args, options);
      };
    `),
  };
  const { stdout } = run([], options);
  assert.ok(stdout.includes(head.slice(0, 12)));
  assert.match(stdout, /0 ahead, 0 behind cached upstream only/);
  assert.match(stdout, /1 skill\(s\) from local HEAD missing/);
  assert.match(stdout, /Missing tracked skill helper/);
  assert.match(stdout, /1 skill\(s\) outside local HEAD/);
  assert.match(stdout, /tracked changes/);
  assert.doesNotMatch(stdout, /up.to.date|push|publish/i);
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'local');
  git('config', 'filter.fixture.clean', 'PRIVATE');
  const changed = run([], options).stdout;
  assert.match(changed, /1 ahead, 0 behind cached upstream only/);
  assert.match(changed, /UNVERIFIED.*tracked skill edits/);
});

// Substitute only subprocess responses, leaving CLI argument handling and file reads intact.
function intercept(body) {
  return ['--import', 'data:text/javascript,' + encodeURIComponent(`
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    ${body}
    syncBuiltinESMExports();
  `)];
}

test('Windows and Mac video prerequisites are advisory; no CLI, package or plugin launches', (t) => {
  const { bin, profile, put, run } = fixture(t);
  put(join(profile, 'skills', 'watch-video', 'SKILL.md'));
  put(join(profile, 'repos', 'engineering-standards', 'README.md'));
  put(join(profile, 'copilot-instructions.md'), readFileSync('copilot-instructions.md', 'utf8')
    .replace('{{STANDARDS_README}}', '~/.copilot/repos/engineering-standards/README.md'));
  put(join(profile, 'config.json'), '{"installedPlugins":[{"name":"svelte","enabled":true},{"name":"visual-pr","enabled":[true]}]}');
  put(join(profile, 'mcp-config.json'), '{invalid PRIVATE');
  for (const platform of ['win32', 'darwin']) {
    for (const name of ['git', 'gh', 'copilot', 'npx', 'python3', 'ffmpeg', 'yap']) {
      put(join(bin, name + (platform === 'win32' ? '.cmd' : '')));
    }
    const node = intercept(`
      Object.defineProperty(process, 'platform', { value: '${platform}' });
      cp.spawnSync = (command, args) => {
        if (command.endsWith('sw_vers')) return {status: 0, stdout: '15.3'};
        if (!/python3(\\.cmd)?$/.test(command) || args.slice(0, 4).join() !== '-I,-B,-S,-c') throw Error('unexpected launch');
        return {status: 0, stdout: '3.9\\nFalse'};
      };
    `);
    const { stdout, status } = run([], { node });
    if (process.release.lts) assert.equal(status, 0);
    assert.match(stdout, /OPTIONAL.*Python 3\.9.*3\.10/);
    assert.match(stdout, /local frames: missing ffprobe/);
    assert.match(stdout, platform === 'win32' ? /faster-whisper not found/ : /requires macOS 26/);
  }
});

test('installer preview keeps direct installs and customized entries, and only lists additions', (t) => {
  const { run } = fixture(t);
  const node = intercept(`
    cp.spawnSync = (command, args) => {
      if (command === 'where.exe' || command === 'which') return {status: 0};
      const output = {
        'plugin list --json': [{name: 'svelte'}],
        'plugin marketplace list --json': [],
        'mcp list --json': {mcpServers: {github: {url: 'PRIVATE'}}},
      }[args.join(' ')];
      if (!output) throw Error('unexpected installer action');
      return { status: 0, stdout: JSON.stringify(output) };
    };
  `);
  const { stdout, status } = run(['--what-if'], { node, script: 'install.mjs' });
  assert.equal(status, 0);
  assert.match(stdout, /Keeping installed plugin: svelte/);
  assert.match(stdout, /Keeping existing MCP server: github/);
  assert.match(stdout, /What if: Install plugin "visual-pr@awesome-copilot"/);
  assert.equal(stdout.match(/What if: Add user MCP server/g).length, 4);
  assert.match(stdout, /What if: Clone/);
  assert.match(stdout, /What if: Create global Copilot instructions/);
});

const fakeCopilot = (inventory) => intercept(`
  cp.spawnSync = (command, args) => {
    if (command === 'where.exe' || command === 'which') return {status: /^(gh|git)/.test(args[0]) ? 1 : 0};
    const output = {
      'plugin list --json': [],
      'plugin marketplace list --json': [],
      'mcp list --json': {mcpServers: ${JSON.stringify(inventory)}},
    }[args.join(' ')];
    if (output) return { status: 0, stdout: JSON.stringify(output) };
    if (!/^(plugin (install|marketplace add)|mcp add) /.test(args.join(' '))) throw Error('unexpected installer action');
    console.log('CALL ' + JSON.stringify(args));
    return { status: 0, stdout: '' };
  };
`);

test('installer works without the private standards repo or gh, honors skips and passes pinned tool selections', (t) => {
  const { run } = fixture(t);
  const node = fakeCopilot({ codegraph: { tools: ['PRIVATE'] } });
  const preview = run(['--what-if', '--no-standards', '--skip=playwright,visual-pr'], { node, script: 'install.mjs' });
  assert.equal(preview.status, 0);
  assert.doesNotMatch(preview.stdout, /CALL|Clone|Create global|playwright"|visual-pr@/);
  assert.match(preview.stdout, /Skipping by request: playwright, visual-pr/);
  assert.match(preview.stdout, /Keeping existing MCP server: codegraph/);
  assert.match(preview.stdout, /Skipping engineering standards/);

  const { stdout, status } = run(['--no-standards', '--skip=playwright,visual-pr'], { node, script: 'install.mjs' });
  assert.equal(status, 0);
  const calls = stdout.match(/^CALL .*$/gm).map((line) => JSON.parse(line.slice(5)));
  assert.deepEqual(calls, [
    ['plugin', 'marketplace', 'add', 'sveltejs/ai-tools'],
    ['plugin', 'install', 'svelte@svelte'],
    ['mcp', 'add', '--transport', 'http', '--tools', '*', 'github', 'https://api.githubcopilot.com/mcp'],
    ['mcp', 'add', '--tools', '*', 'dev.svelte/mcp', '--', 'npx', '-y', '@sveltejs/mcp@latest'],
    ['mcp', 'add', '--tools', '*', 'chrome-devtools', '--', 'npx', '-y', 'chrome-devtools-mcp@latest'],
  ]);
});

test('standards clone needs gh, and option errors exit 2 before any action', (t) => {
  const { run } = fixture(t);
  const node = fakeCopilot({});
  const missing = run(['--what-if'], { node, script: 'install.mjs', allowStderr: true });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing git.*--no-standards/);
  for (const script of ['install.mjs', 'doctor.mjs']) {
    for (const args of [['--skip=nope'], ['--no-standards', '--standards=x'], ['--bogus']]) {
      const result = run(args, { node, script, allowStderr: true });
      assert.equal(result.status, 2);
      assert.match(result.stderr, /Usage:.*--skip=/);
    }
  }
});

test('narrowed tool lists are validated before being passed to the CLI', async () => {
  const { mcpAddArgs } = await import('./setup.mjs');
  const server = { command: ['npx', '-y', '@playwright/mcp@latest'] };
  assert.deepEqual(mcpAddArgs('playwright', { ...server, tools: ['browser_snapshot', 'browser_navigate'] }),
    ['--tools', 'browser_snapshot,browser_navigate', 'playwright', '--', 'npx', '-y', '@playwright/mcp@latest']);
  assert.throws(() => mcpAddArgs('playwright', { ...server, tools: [] }), /--skip=playwright/);
  assert.throws(() => mcpAddArgs('playwright', { ...server, tools: ['a&b'] }), /tool names/);
});

test('doctor reports tool exposure, intentional skips and the no-standards path', (t) => {
  const { profile, bin, put, run } = fixture(t);
  for (const name of ['copilot', 'npx']) put(join(bin, name + (process.platform === 'win32' ? '.cmd' : '')));
  put(join(profile, 'config.json'), '{"installedPlugins":[{"name":"svelte","enabled":true},{"name":"visual-pr","enabled":true}]}');
  put(join(profile, 'settings.json'), '{"enabledPlugins":{"svelte@svelte":true,"visual-pr@awesome-copilot":true}}');
  const local = (pkg, tools = ['*']) => ({ type: 'local', command: 'npx', args: ['-y', pkg], tools });
  put(join(profile, 'mcp-config.json'), JSON.stringify({ mcpServers: {
    github: { type: 'http', url: 'https://api.githubcopilot.com/mcp', tools: ['*'] },
    'dev.svelte/mcp': local('@sveltejs/mcp@latest'),
    'chrome-devtools': local('chrome-devtools-mcp@latest', ['take_snapshot']),
    playwright: local('@playwright/mcp@latest'),
  } }));
  const { stdout, status } = run(['--no-standards', '--skip=codegraph,playwright,visual-pr']);
  assert.equal(status, 1);
  assert.match(stdout, /OK.*MCP github registration matches \(all tools "\*"\)/);
  assert.match(stdout, /OK.*MCP dev.svelte\/mcp registration matches \(all tools "\*"; floats with @latest, release not verified\)/);
  assert.match(stdout, /DRIFT.*MCP chrome-devtools: tool selection differs/);
  assert.match(stdout, /SKIPPED.*MCP codegraph: Skipped by --skip\./);
  assert.match(stdout, /INFO.*MCP playwright: Skipped by --skip but still registered/);
  assert.match(stdout, /INFO.*Plugin visual-pr: Skipped by --skip but still registered/);
  assert.match(stdout, /SKIPPED.*Engineering standards and global instructions/);
  assert.match(stdout, /OPTIONAL.*gh on PATH; not needed/);
  assert.doesNotMatch(stdout, /MISSING/);
});

test('--browser=edge adds Edge arguments only for browser servers, and refuses when Edge is missing', (t) => {
  const { home, profile, put, run } = fixture(t);
  const win32 = intercept(`Object.defineProperty(process, 'platform', { value: 'win32' });`)[1];
  const node = [...fakeCopilot({}), '--import', win32];
  const empty = { 'ProgramFiles(x86)': join(home, 'none') };
  const missing = run(['--browser=edge', '--no-standards', '--what-if'], { node, script: 'install.mjs', env: empty, allowStderr: true });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Microsoft Edge not found.*omit --browser=edge/);
  assert.match(run(['--browser=edge', '--no-standards'], { env: empty, node: ['--import', win32] }).stdout, /MISSING.*Microsoft Edge/);
  assert.equal(run(['--browser=edge', '--skip=chrome-devtools,playwright', '--no-standards', '--what-if'],
    { node, script: 'install.mjs', env: empty }).status, 0);
  if (process.platform !== 'win32') return;

  const root = join(home, 'Program Files (x86)');
  const exe = join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
  put(exe);
  const env = { 'ProgramFiles(x86)': root };
  const { stdout, status } = run(['--browser=edge', '--no-standards', '--skip=svelte,visual-pr'], { node, script: 'install.mjs', env });
  assert.equal(status, 0);
  const calls = stdout.match(/^CALL .*$/gm).map((line) => JSON.parse(line.slice(5)));
  assert.deepEqual(calls.find((args) => args.includes('chrome-devtools')).slice(-3), ['chrome-devtools-mcp@latest', '--executablePath', exe]);
  assert.deepEqual(calls.find((args) => args.includes('playwright')).slice(-3), ['@playwright/mcp@latest', '--browser', 'msedge']);
  assert.deepEqual(calls.find((args) => args.includes('codegraph')).at(-1), '--no-telemetry');

  const local = (...args) => ({ type: 'local', command: 'npx', args: ['-y', ...args], tools: ['*'] });
  put(join(profile, 'mcp-config.json'), JSON.stringify({ mcpServers: {
    'chrome-devtools': local('chrome-devtools-mcp@latest', '--executablePath', exe),
    playwright: local('@playwright/mcp@latest', '--browser', 'msedge'),
  } }));
  const edge = run(['--browser=edge'], { env }).stdout;
  assert.match(edge, /OK.*Microsoft Edge found/);
  assert.match(edge, /OK.*MCP chrome-devtools registration matches/);
  assert.match(edge, /OK.*MCP playwright registration matches/);
  assert.match(run([], { env }).stdout, /DRIFT.*MCP playwright: expected npx -y @playwright\/mcp@latest\./);
});
