import type { McpConfig } from './types';

export interface CatalogEntry {
  name: string;
  title: string;
  description: string;
  kind: 'local' | 'remote';
  config: McpConfig;
  /** Values you have to fill in before it will work. */
  needs?: string[];
  website?: string;
  registryName?: string;
}

/**
 * A starter shelf of widely used servers. Commands and URLs change, so each
 * one opens in the form for a look before it is added if it needs anything.
 */
export const POPULAR: CatalogEntry[] = [
  {
    name: 'filesystem',
    title: 'Filesystem',
    description: 'Read, write and search files inside the folders you allow.',
    kind: 'local',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '<folder>'] },
    needs: ['folder path'],
  },
  {
    name: 'github',
    title: 'GitHub',
    description: 'Repos, issues, pull requests and code search through GitHub’s hosted server.',
    kind: 'remote',
    config: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ' } },
    needs: ['personal access token'],
  },
  {
    name: 'playwright',
    title: 'Playwright',
    description: 'Drive a real browser: open pages, click, type, read the accessibility tree.',
    kind: 'local',
    config: { command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
  },
  {
    name: 'chrome-devtools',
    title: 'Chrome DevTools',
    description: 'Inspect a live Chrome: console, network, performance traces.',
    kind: 'local',
    config: { command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] },
  },
  {
    name: 'context7',
    title: 'Context7',
    description: 'Current, version-specific library documentation pulled into the turn.',
    kind: 'local',
    config: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] },
  },
  {
    name: 'pagerduty',
    title: 'PagerDuty',
    description: 'Incidents, services, schedules and on-call from the PagerDuty API.',
    kind: 'local',
    config: { command: 'uvx', args: ['pagerduty-mcp'], env: { PAGERDUTY_USER_API_KEY: '' } },
    needs: ['PAGERDUTY_USER_API_KEY'],
  },
  {
    name: 'notion',
    title: 'Notion',
    description: 'Search, read and write pages in a Notion workspace. Signs in with OAuth.',
    kind: 'remote',
    config: { type: 'http', url: 'https://mcp.notion.com/mcp' },
  },
  {
    name: 'linear',
    title: 'Linear',
    description: 'Issues, projects and cycles. Signs in with OAuth.',
    kind: 'remote',
    config: { type: 'http', url: 'https://mcp.linear.app/mcp' },
  },
  {
    name: 'sentry',
    title: 'Sentry',
    description: 'Errors, issues and traces from your Sentry organisation. Signs in with OAuth.',
    kind: 'remote',
    config: { type: 'http', url: 'https://mcp.sentry.dev/mcp' },
  },
  {
    name: 'atlassian',
    title: 'Atlassian',
    description: 'Jira and Confluence through Atlassian’s hosted server. Signs in with OAuth.',
    kind: 'remote',
    config: { type: 'sse', url: 'https://mcp.atlassian.com/v1/sse' },
  },
  {
    name: 'kubernetes',
    title: 'Kubernetes',
    description: 'Query and manage the cluster in your current kubeconfig context.',
    kind: 'local',
    config: { command: 'npx', args: ['-y', 'kubernetes-mcp-server@latest'] },
  },
  {
    name: 'fetch',
    title: 'Fetch',
    description: 'Fetch a URL and hand the page back as markdown.',
    kind: 'local',
    config: { command: 'uvx', args: ['mcp-server-fetch'] },
  },
  {
    name: 'git',
    title: 'Git',
    description: 'Status, diff, log and commits against a local repository.',
    kind: 'local',
    config: { command: 'uvx', args: ['mcp-server-git'] },
  },
  {
    name: 'memory',
    title: 'Memory',
    description: 'A small knowledge graph the model can write to and read back.',
    kind: 'local',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
  },
  {
    name: 'sequential-thinking',
    title: 'Sequential thinking',
    description: 'A scratchpad tool for stepwise reasoning. Handy as a harmless test server.',
    kind: 'local',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking'] },
  },
  {
    name: 'time',
    title: 'Time',
    description: 'Current time and timezone conversion. The smallest useful server there is.',
    kind: 'local',
    config: { command: 'uvx', args: ['mcp-server-time'] },
  },
];
