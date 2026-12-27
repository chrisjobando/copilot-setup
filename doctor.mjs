#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { accessSync, constants, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  browserServers, displayPath, findEdge, instructions, parseOptions, plugins, servers, standardsCandidates, usage,
} from './setup.mjs';

const args = process.argv.slice(2);
const options = parseOptions(args);
if (options.error) {
  console.error(`${options.error}\nUsage: node doctor.mjs ${usage}`);
  process.exit(2);
}

const home = homedir();
const profile = join(home, '.copilot');
const windows = process.platform === 'win32';
const review = 'Review in Customize > Installed.';
const preview = 'Preview additions with node install.mjs --what-if' + (args.length ? ' and the same options.' : '.');
const skipped = (name) => options.skip.has(name);
const skipNote = 'Skipped by --skip';

function report(state, message) {
  console.log(`[${state}] ${message}`);
  if (['MISSING', 'DISABLED', 'DRIFT', 'OUTDATED'].includes(state)) process.exitCode = 1;
}

function file(path) {
  return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

// Look up shims without executing them (especially npx, Copilot and package managers).
function executable(name) {
  for (const directory of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const suffix of windows ? ['.exe', '.cmd', '.bat'] : ['']) {
      const path = join(directory.replace(/^"|"$/g, ''), name + suffix);
      try {
        if (!file(path)) continue;
        accessSync(path, constants.X_OK);
        return path;
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      }
    }
  }
}

// Never pass through credentials, Git trace destinations, Python startup options or probe output.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|HOME|USERPROFILE|SYSTEMROOT|WINDIR|APPDATA|LOCALAPPDATA)$/i.test(key)));
function probe(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd, encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '',
      GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    },
  });
  if (!result.error && result.status === 0) return result.stdout.trim();
}

const git = executable('git');
function checkout(root, label) {
  if (!git || !statSync(join(root, '.git'), { throwIfNoEntry: false })) {
    report('UNVERIFIED', `${label}: need Git on PATH and a checkout here to check revision and sync.`);
    return;
  }
  const read = (...args) => probe(git, ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', ...args], root);
  const head = read('rev-parse', '--verify', 'HEAD');
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) {
    report('UNVERIFIED', `${label}: cannot read local HEAD. Check the checkout and Git access.`);
    return;
  }
  report('INFO', `${label}: local HEAD ${head.slice(0, 12)}.`);
  const counts = read('rev-list', '--left-right', '--count', 'HEAD...@{upstream}')?.match(/^(\d+)\s+(\d+)$/);
  if (counts) {
    const [, ahead, behind] = counts;
    report('INFO', `${label}: ${ahead} ahead, ${behind} behind cached upstream only.` +
      (ahead !== '0' || behind !== '0' ? ' Review local commits and check the remote separately.' : ''));
  } else {
    report('UNVERIFIED', `${label}: no usable cached upstream. Check branch tracking.`);
  }
  return read;
}

function checkStandards() {
  if (options.standards === false) {
    report('SKIPPED', 'Engineering standards and global instructions (--no-standards or standards: null in setup.mjs).');
    return;
  }
  const candidates = standardsCandidates(home, options.standards);
  const root = candidates.find((dir) => file(join(dir, 'README.md')));
  const readme = displayPath(home, join(root ?? candidates[0], 'README.md'));
  if (root) {
    report('OK', `Engineering standards: ${readme}`);
    checkout(root, 'Standards');
  } else {
    report('MISSING', `Engineering standards: ${readme}. Check --standards=<path> or the checkout.`);
  }
  const destination = join(profile, 'copilot-instructions.md');
  if (!file(destination)) return report('MISSING', `Global instructions. ${preview}`);
  const text = readFileSync(destination, 'utf8').replaceAll('\r\n', '\n');
  if (text === instructions(readme).replaceAll('\r\n', '\n')) {
    report('OK', 'Global instructions match the rendered template.');
  } else {
    report('DRIFT', `Global instructions ${text.includes(readme) ? 'differ from the template' : 'lack the expected standards path'}. Compare copilot-instructions.md manually; preserve custom edits.`);
  }
}

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function config(name, absent = {}) {
  try {
    // Copilot writes a comment header in config.json. Never print a parser exception.
    const data = JSON.parse(readFileSync(join(profile, name), 'utf8').replace(/^\uFEFF/, '').replace(/^\s*\/\/.*$/gm, ''));
    if (record(data)) return data;
  } catch (error) {
    if (error.code === 'ENOENT') return absent;
    if (!(error instanceof SyntaxError) && !error.code) throw error;
  }
  report('UNVERIFIED', `${name} is unreadable or unsupported. ${review}`);
}

function checkPlugins(settings) {
  const configFile = config('config.json');
  if (!configFile) return;
  const entries = configFile.installedPlugins;
  const enabled = settings?.enabledPlugins;
  const inventory = Array.isArray(entries) && entries.every((item) => typeof item?.name === 'string');
  if (!inventory && Object.keys(plugins).some((spec) => !skipped(spec.split('@')[0]))) {
    return report('UNVERIFIED', `Plugin inventory unavailable. ${review}`);
  }
  for (const spec of Object.keys(plugins)) {
    const [name] = spec.split('@');
    const plugin = inventory && entries.find((item) => item.name === name);
    const label = `Plugin ${name}`;
    if (skipped(name)) {
      report(plugin ? 'INFO' : 'SKIPPED', `${label}: ${skipNote}${plugin ? ' but still registered. Remove it if unwanted.' : '.'}`);
      continue;
    }
    if (!plugin) {
      report('MISSING', `${label} registration. ${preview}`);
      continue;
    }
    const key = typeof plugin.marketplace === 'string' ? `${name}@${plugin.marketplace}` : spec;
    const flags = [plugin.enabled, enabled?.[key], enabled?.[name]].flat().filter((v) => v !== undefined);
    const version = typeof plugin.version === 'string' && /^\d+\.\d+\.\d+$/.test(plugin.version) ? ` ${plugin.version}` : '';
    if (flags.includes(false)) report('DISABLED', `${label}${version}. ${review}`);
    else if (!settings || (enabled !== undefined && !record(enabled)) || !flags.length || flags.some((v) => v !== true)) {
      report('UNVERIFIED', `${label}${version} registered; check enablement. ${review}`);
    } else report('OK', `${label}${version} registered and enabled.`);
  }
}

function olderPackage(actual, expected) {
  const pinned = /^(.+)@(\d+)\.(\d+)\.(\d+)$/;
  const from = typeof actual === 'string' && actual.match(pinned);
  const to = expected.match(pinned);
  if (!from || !to || from[1] !== to[1]) return false;
  for (let i = 2; i <= 4; i++) {
    if (Number(from[i]) !== Number(to[i])) return Number(from[i]) < Number(to[i]);
  }
  return false;
}

function checkServers(settings) {
  const data = config('mcp-config.json', { mcpServers: {} });
  if (!data) return;
  if (!record(data.mcpServers)) return report('UNVERIFIED', `No recognized global MCP inventory. ${review}`);
  const edge = options.browser === 'edge' ? findEdge() : undefined;
  if (options.browser === 'edge' && Object.keys(servers).some((name) => servers[name].edge && !skipped(name))) {
    if (edge) report('OK', 'Microsoft Edge found for browser MCP servers.');
    else report('MISSING', 'Microsoft Edge in its standard location for --browser=edge.');
  }
  for (const [name, spec] of Object.entries(browserServers(options.browser, edge))) {
    const server = data.mcpServers[name];
    const label = `MCP ${name}`;
    if (skipped(name)) {
      report(server === undefined ? 'SKIPPED' : 'INFO',
        `${label}: ${skipNote}${server === undefined ? '.' : ' but still registered. Remove it if unwanted.'}`);
      continue;
    }
    if (!record(server)) {
      if (server === undefined) report('MISSING', `${label} registration. ${preview}`);
      else report('UNVERIFIED', `${label}: unsupported entry. ${review}`);
      continue;
    }
    const disabled = server.disabled === true || server.enabled === false ||
      [settings?.disabledMcpServers, data.disabledMcpServers].some((list) => Array.isArray(list) && list.includes(name));
    if (disabled) report('DISABLED', `${label}. ${review}`);
    const [command, ...commandArgs] = spec.command ?? [];
    const matches = spec.url ? server.type === 'http' && server.url === spec.url
      : server.type === 'local' && server.command === command && JSON.stringify(server.args) === JSON.stringify(commandArgs);
    const expected = spec.tools === '*' ? ['*'] : spec.tools;
    const exposure = spec.tools === '*' ? 'all tools "*"' : `${expected.length} listed tool(s)`;
    const tools = Array.isArray(server.tools) ? server.tools : undefined;
    const toolsMatch = spec.tools === '*' ? tools?.includes('*')
      : tools?.length === expected.length && expected.every((tool) => tools.includes(tool));
    if (!spec.url && server.command === command && Array.isArray(server.args) && olderPackage(server.args[1], commandArgs[1])) {
      report('OUTDATED', `${label} configured below ${commandArgs[1]}. ${review}`);
    } else if (!matches) {
      report('DRIFT', `${label}: expected ${spec.url ?? spec.command.join(' ')}. ${review}`);
    } else if (!toolsMatch) {
      report('DRIFT', `${label}: tool selection differs from setup.mjs (${exposure}). ${review}`);
    } else if (!disabled) {
      const floats = commandArgs.some((arg) => /@latest$/.test(arg)) ? '; floats with @latest, release not verified' : '';
      report('OK', `${label} registration matches (${exposure}${floats}).`);
    }
  }
}

function checkPython(video) {
  const commands = windows ? ['python', 'python3'] : ['python3', 'python'];
  const candidates = commands.map(executable).filter(Boolean);
  const python = candidates.find((path) => !/[\\/]WindowsApps[\\/]/i.test(path));
  if (!candidates.length) {
    report('OPTIONAL', 'Missing Python on PATH. Use Python 3.10+ for personal skill helpers.');
    if (video && windows) report('UNVERIFIED', '/watch-video transcription: check faster-whisper after Python setup.');
    return;
  }
  // Skip site initialization (.pth scripts), bytecode writes and importing the transcription engine.
  const script = `import sys
print('%d.%d' % sys.version_info[:2])
${video && windows ? `import site, os
paths = [*site.getsitepackages(), site.getusersitepackages(), os.path.join(os.path.dirname(sys.executable), '..', 'Lib', 'site-packages')]
print(any(os.path.isfile(os.path.join(p, 'faster_whisper', '__init__.py')) for p in paths))` : ''}`;
  const output = python && probe(python, ['-I', '-B', '-S', '-c', script]);
  const version = output?.match(/^(\d+)\.(\d+)(?:\r?\n(True|False))?$/);
  if (!version) return report('UNVERIFIED', 'Check Python 3.10+ and any transcription package in your skill environment.');
  const [, major, minor, whisper] = version;
  const compatible = Number(major) > 3 || (major === '3' && Number(minor) >= 10);
  report(compatible ? 'OK' : 'OPTIONAL', `Python ${major}.${minor} for skill helpers${compatible ? '.' : '; use Python 3.10+.'}`);
  if (video && windows) {
    report(whisper === 'True' ? 'OK' : 'OPTIONAL', '/watch-video transcription: faster-whisper ' +
      (whisper === 'True' ? 'package found.' : 'not found in standard Python package directories. Check your environment.'));
  }
}

function checkSkillFiles(root, installed, read) {
  const tracked = read('ls-tree', '-r', '--name-only', '-z', 'HEAD');
  if (tracked === undefined) report('UNVERIFIED', 'Cannot compare skills with local HEAD.');
  else {
    const paths = tracked.split('\0');
    const names = paths.filter((path) => /^[^/]+\/SKILL\.md$/.test(path)).map((path) => path.split('/')[0]);
    const missing = names.filter((name) => !installed.has(name)).length;
    const extra = [...installed].filter((name) => !names.includes(name)).length;
    if (missing) report('OPTIONAL', `${missing} skill(s) from local HEAD missing. Inspect git status in ~/.copilot/skills.`);
    if (extra) report('INFO', `${extra} skill(s) outside local HEAD; machine-only skills are fine.`);
    const required = paths.filter((path) => installed.has(path.split('/')[0]) && /^[^/]+\/(scripts\/(?!test_)|references\/)/.test(path));
    if (required.some((path) => !file(join(root, path)))) {
      report('OPTIONAL', 'Missing tracked skill helper or reference. Inspect git status in ~/.copilot/skills.');
    }
  }
  // Even a status check can invoke a repository-defined clean filter.
  const keys = read('config', '--name-only', '--list');
  const changes = keys !== undefined && !/^filter\..*\.(clean|process)$/im.test(keys)
    ? read('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=all') : undefined;
  if (changes === undefined) report('UNVERIFIED', 'Cannot check tracked skill edits. Check Git access and configured filters.');
  else if (changes) report('INFO', 'Skills have tracked changes. Preserve edits before syncing.');
  else report('OK', 'No tracked skill edits.');
}

function checkSkills(settings) {
  const root = join(profile, 'skills');
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    return report('OPTIONAL', 'Missing ~/.copilot/skills. Set up personal skills there if you use them.');
  }
  const installed = new Set(readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => entry.name).filter((name) => file(join(root, name, 'SKILL.md'))));
  report(installed.size ? 'INFO' : 'OPTIONAL', `${installed.size} personal SKILL.md files found. Check Customize > Skills for activation.`);
  if (Array.isArray(settings?.disabledSkills)) {
    const disabled = settings.disabledSkills.filter((name) => installed.has(name));
    if (disabled.length) report('OPTIONAL', `${disabled.length} personal skill(s) marked disabled. Review Customize > Skills.`);
  }
  const read = checkout(root, 'Skills');
  if (read) checkSkillFiles(root, installed, read);
  for (const name of ['finish-dev', 'update-pr', 'land-pr', 'address-pr-feedback']) {
    if (installed.has(name) && (!installed.has('create-pr') || !file(join(root, 'create-pr', 'references', 'repository-context.md')))) {
      report('OPTIONAL', `/${name} needs the sibling create-pr skill and repository-context.md. Check the skills checkout.`);
    }
  }
  if (installed.has('new-project')) {
    if (process.versions.node.split('.')[0] !== '24') report('OPTIONAL', '/new-project: verify Node 24 for the starter.');
    if (!executable('pnpm')) report('OPTIONAL', '/new-project: pnpm missing on PATH. Check the starter pin.');
  }
  const video = installed.has('watch-video');
  checkPython(video);
  if (!video) return;
  for (const [feature, tools] of [['local frames', ['ffmpeg', 'ffprobe']], ['links', ['yt-dlp']]]) {
    const missing = tools.filter((tool) => !executable(tool));
    if (missing.length) report('OPTIONAL', `/watch-video ${feature}: missing ${missing.join(', ')} on PATH. See the skill setup.`);
  }
  if (process.platform === 'darwin') {
    const version = probe('/usr/bin/sw_vers', ['-productVersion']);
    if (!executable('yap')) report('OPTIONAL', '/watch-video transcription: missing yap on PATH.');
    if (!/^\d+(\.\d+)*$/.test(version)) report('UNVERIFIED', 'Check macOS 26+ for yap transcription.');
    else if (Number(version.split('.')[0]) < 26) report('OPTIONAL', '/watch-video transcription: yap requires macOS 26+.');
  }
}

console.log('Copilot setup (offline, default profile)');
report(process.release.lts ? 'OK' : 'DRIFT', `Node ${process.versions.node}${process.release.lts ? ' LTS.' : '. Use a current LTS release.'}`);
const needs = {
  copilot: true,
  npx: Object.entries(servers).some(([name, server]) => !skipped(name) && server.command?.[0] === 'npx'),
  git: options.standards !== false,
  gh: options.standards !== false,
};
for (const [name, needed] of Object.entries(needs)) {
  if (executable(name)) report('OK', `${name} on PATH.`);
  else if (!needed) report('OPTIONAL', `${name} on PATH; not needed for the selected setup.`);
  else report('MISSING', `${name} on PATH. See README.md > First setup.` +
    (name === 'copilot' ? ' The app may still have a bundled CLI.' : ''));
}
const settings = config('settings.json');
for (const [label, check] of Object.entries({ Standards: checkStandards, Plugins: checkPlugins, MCP: checkServers, Skills: checkSkills })) {
  if (label === 'Skills') console.log('\nPersonal skills (advisory)');
  try {
    check(settings);
  } catch (error) {
    if (!error.code) throw error;
    report('UNVERIFIED', `${label}: check local file access and format.`);
  }
}
report('UNVERIFIED', 'Live Git state, newer plugin and package releases, MCP tool names, authentication and runtime availability. Check separately.');
