#!/usr/bin/env node
// Add-only installer for the Copilot setup in setup.mjs. Run `node install.mjs --what-if` to preview.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  browserServers, displayPath, findEdge, instructions, mcpAddArgs, parseOptions, plugins as pluginSources,
  servers, standards as standardsRepo, standardsCandidates, usage,
} from './setup.mjs';

const options = parseOptions(process.argv.slice(2), ['--what-if', '--dry-run']);
if (options.error) {
  console.error(`${options.error}\nUsage: node install.mjs [--what-if] ${usage}`);
  process.exit(2);
}
const whatIf = options.flags.size > 0;
const edge = options.browser === 'edge' ? findEdge() : undefined;
const selectedPlugins = Object.entries(pluginSources).filter(([spec]) => !options.skip.has(spec.split('@')[0]));
const selectedServers = Object.entries(browserServers(options.browser, edge)).filter(([name]) => !options.skip.has(name));

const isWindows = process.platform === 'win32';
const home = homedir();

function run(command, commandArgs, { capture = false, shell = false } = {}) {
  // With a shell, Node joins arguments unquoted, so quote paths such as "C:\Program Files (x86)\...".
  const finalArgs = shell ? commandArgs.map((arg) => (/[\s()]/.test(arg) ? `"${arg}"` : arg)) : commandArgs;
  const result = spawnSync(command, finalArgs, {
    shell,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${commandArgs.join(' ')} failed${result.error ? `: ${result.error.message}` : ''}`);
  }
  return result.stdout;
}

function has(command) {
  const result = spawnSync(isWindows ? 'where.exe' : 'which', [command], { stdio: 'ignore' });
  return result.status === 0;
}

const copilotCommand = isWindows ? (has('copilot.exe') ? 'copilot.exe' : 'copilot.cmd') : 'copilot';
// Only the Windows npm shim needs a shell. Arguments come from this repository, and setup.mjs restricts tool names.
const copilot = (...commandArgs) =>
  run(copilotCommand, commandArgs, { capture: true, shell: copilotCommand === 'copilot.cmd' });
const copilotJson = (...commandArgs) => JSON.parse(copilot(...commandArgs, '--json'));

function apply(target, action, fn) {
  if (whatIf) {
    console.log(`What if: ${action} "${target}"`);
    return false;
  }
  fn();
  return true;
}

function main() {
  const required = [copilotCommand];
  if (selectedServers.some(([, server]) => server.command?.[0] === 'npx')) required.push('npx');
  for (const command of required) {
    if (!has(command)) throw new Error(`Missing ${command.replace(/\.(exe|cmd)$/, '')}. See README.md for prerequisites.`);
  }
  if (options.skip.size) console.log(`Skipping by request: ${[...options.skip].join(', ')}`);
  if (options.browser === 'edge' && selectedServers.some(([name]) => servers[name].edge)) {
    if (!edge) throw new Error('Microsoft Edge not found in its standard location. Install it or omit --browser=edge.');
    console.log(`Using Microsoft Edge for browser MCP servers: ${edge}`);
  }
  const addArgs = Object.fromEntries(selectedServers.map(([name, server]) => [name, mcpAddArgs(name, server)]));

  const plugins = copilotJson('plugin', 'list');
  const markets = copilotJson('plugin', 'marketplace', 'list');
  const inventory = copilotJson('mcp', 'list');
  if (!inventory?.mcpServers || typeof inventory.mcpServers !== 'object') {
    throw new Error('Unexpected MCP inventory. Update Copilot CLI and retry.');
  }

  for (const [spec, repository] of selectedPlugins) {
    const [name, market] = spec.split('@');
    const existing = plugins.find((plugin) => plugin.name === name);
    if (existing) {
      console.log(`Keeping installed plugin: ${name}`);
      if ([existing.enabled].flat().includes(false)) {
        console.warn(`Warning: ${name} is disabled. Review it in Customize > Installed.`);
      }
      continue;
    }
    const registered = markets.find((entry) => entry.name === market);
    if (registered) {
      if (registered.source !== `GitHub: ${repository}`) {
        throw new Error(`Marketplace '${market}' does not point to ${repository}. Review it before installing.`);
      }
    } else {
      apply(repository, 'Register plugin marketplace', () => copilot('plugin', 'marketplace', 'add', repository));
      markets.push({ name: market, source: `GitHub: ${repository}` });
    }
    apply(spec, 'Install plugin', () => copilot('plugin', 'install', spec));
  }

  for (const [name, server] of selectedServers) {
    if (name in inventory.mcpServers) {
      console.log(`Keeping existing MCP server: ${name}`);
    } else {
      const tools = server.tools === '*' ? 'all tools' : `${server.tools.length} selected tool(s)`;
      apply(name, `Add user MCP server (${tools})`, () => copilot('mcp', 'add', ...addArgs[name]));
    }
  }

  if (options.standards === false) {
    console.log('Skipping engineering standards and global instructions.');
  } else {
    installInstructions(findStandards());
  }

  console.log('Optional app features and connectors are set up in Copilot itself. See README.md.');
}

function findStandards() {
  const candidates = standardsCandidates(home, options.standards);
  const found = candidates.find((path) => existsSync(join(path, 'README.md')));
  if (found) {
    console.log(`Using engineering standards at ${found}`);
    return found;
  }
  const target = candidates[0];
  if (options.standards || !standardsRepo) {
    throw new Error(`${target} has no README.md. Pass a valid --standards=<path> or --no-standards.`);
  }
  if (existsSync(target)) {
    throw new Error(`${target} exists but has no README.md. Fix it, pass --standards=<path> or --no-standards.`);
  }
  for (const command of ['git', 'gh']) {
    if (!has(command)) throw new Error(`Missing ${command} to clone ${standardsRepo.repo}. Install it or pass --no-standards.`);
  }
  apply(target, `Clone ${standardsRepo.repo} to`, () => {
    mkdirSync(dirname(target), { recursive: true });
    run('gh', ['repo', 'clone', standardsRepo.repo, target]);
  });
  return target;
}

function installInstructions(standards) {
  const destination = join(home, '.copilot', 'copilot-instructions.md');
  const readme = displayPath(home, join(standards, 'README.md'));
  if (existsSync(destination)) {
    console.log(`Keeping existing global instructions: ${destination}`);
    if (!readFileSync(destination, 'utf8').includes(readme)) {
      console.warn(`Warning: it doesn't mention ${readme}. Compare it with copilot-instructions.md here.`);
    }
    return;
  }
  const content = instructions(readme);
  apply(destination, 'Create global Copilot instructions', () => {
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, content);
  });
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
