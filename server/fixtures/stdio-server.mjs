// A tiny stdio MCP server used by the tests. Two pages of tools, to exercise paging.
import readline from 'node:readline';

const pages = {
  '': { tools: [{ name: 'list_incidents', description: 'List incidents.', inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } } }], nextCursor: 'p2' },
  p2: { tools: [{ name: 'get_incident', description: 'Fetch one incident.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } }] },
};

console.log('starting up'); // noise on stdout, which real servers sometimes emit
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  const result =
    msg.method === 'initialize'
      ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1.0.0' } }
      : pages[msg.params?.cursor || ''];
  console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
});
