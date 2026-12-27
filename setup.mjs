import { readFileSync, statSync } from 'node:fs';
import { join, relative, sep, win32 } from 'node:path';

// Edit this file in your fork. install.mjs and doctor.mjs both read it.

// Personal default: a GitHub repository cloned for global instructions. In a fork, set your own
// { repo: '<owner>/<repo>', folder: '<folder>' }, or null to skip standards and instructions.
export const standards = { repo: 'chrisjobando/engineering-standards', folder: 'engineering-standards' };

// Plugin spec (name@marketplace) and the GitHub repository that hosts the marketplace.
export const plugins = {
  'svelte@svelte': 'sveltejs/ai-tools',
  'visual-pr@awesome-copilot': 'github/awesome-copilot',
};

// User MCP servers. `tools` is passed to `copilot mcp add --tools`: '*' for all, or a list of tool names.
// `edge` returns the extra arguments used with --browser=edge. Browser and Svelte servers float with
// @latest; CodeGraph is pinned. See "Package versions" in README.md.
export const servers = {
  github: { url: 'https://api.githubcopilot.com/mcp', tools: '*' },
  'dev.svelte/mcp': { command: ['npx', '-y', '@sveltejs/mcp@latest'], tools: '*' },
  'chrome-devtools': {
    command: ['npx', '-y', 'chrome-devtools-mcp@latest'], tools: '*', edge: (exe) => ['--executablePath', exe],
  },
  playwright: { command: ['npx', '-y', '@playwright/mcp@latest'], tools: '*', edge: () => ['--browser', 'msedge'] },
  codegraph: { command: ['npx', '-y', '@colbymchenry/codegraph@1.6.7', 'serve', '--mcp', '--no-telemetry'], tools: '*' },
};

// Standard Microsoft Edge install locations; returns the first that exists.
export function findEdge(platform = process.platform, env = process.env) {
  const candidates = platform === 'win32'
    ? [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean)
      .map((root) => win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    : platform === 'darwin' ? ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'];
  return candidates.find((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
}

// Servers with the selected browser applied. `edge` is the Edge executable path, if found.
export function browserServers(browser, edge) {
  if (browser !== 'edge') return servers;
  return Object.fromEntries(Object.entries(servers).map(([name, server]) => [name, server.edge
    ? { ...server, command: [...server.command, ...server.edge(edge ?? '<msedge>')] } : server]));
}

export function mcpAddArgs(name, server) {
  const list = server.tools === '*' ? ['*'] : server.tools;
  if (!Array.isArray(list) || !list.length || !list.every((tool) => /^[\w.*-]+$/.test(tool))) {
    throw new Error(`MCP ${name}: tools must be '*' or a non-empty list of tool names. Use --skip=${name} to omit it.`);
  }
  const tools = ['--tools', list.join(',')];
  return server.url
    ? ['--transport', 'http', ...tools, name, server.url]
    : [...tools, name, '--', ...server.command];
}

export const usage = '[--skip=<plugin-or-server>,...] [--browser=chrome|edge] [--standards=<path> | --no-standards]';

// Parse options shared by install.mjs and doctor.mjs. Returns an error message for invalid input.
export function parseOptions(args, extra = []) {
  const options = { skip: new Set(), standards: standards ? undefined : false, browser: 'chrome', flags: new Set() };
  for (const arg of args) {
    if (extra.includes(arg)) options.flags.add(arg);
    else if (arg === '--no-standards') options.standards = false;
    else if (/^--standards=.+$/.test(arg)) options.standards = arg.slice('--standards='.length);
    else if (/^--browser=(chrome|edge)$/.test(arg)) options.browser = arg.slice('--browser='.length);
    else if (/^--skip=.+$/.test(arg)) arg.slice('--skip='.length).split(',').filter(Boolean).forEach((name) => options.skip.add(name));
    else return { error: `Unknown option: ${arg}` };
  }
  if (args.includes('--no-standards') && args.some((arg) => arg.startsWith('--standards='))) {
    return { error: 'Use either --standards=<path> or --no-standards.' };
  }
  const known = [...Object.keys(plugins).map((spec) => spec.split('@')[0]), ...Object.keys(servers)];
  const unknown = [...options.skip].filter((name) => !known.includes(name));
  if (unknown.length) return { error: `Unknown --skip name: ${unknown.join(', ')}. Choose from ${known.join(', ')}.` };
  return options;
}

export function standardsCandidates(home, standardsArg) {
  if (standardsArg) return [standardsArg];
  const folder = standards?.folder ?? 'engineering-standards';
  return [join(home, 'repos', folder), join(home, '.copilot', 'repos', folder)];
}

export function displayPath(home, path) {
  const fromHome = relative(home, path);
  if (fromHome.startsWith('..') || fromHome === path) return path.split(sep).join('/');
  return `~/${fromHome.split(sep).join('/')}`;
}

export function instructions(readme) {
  const template = readFileSync(new URL('./copilot-instructions.md', import.meta.url), 'utf8');
  return template.replaceAll('{{STANDARDS_README}}', readme);
}
