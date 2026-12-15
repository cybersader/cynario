// A real Node socket matters: route.fulfill cannot deliver a prefix then break the connection.
import { createServer } from 'node:http';
const good = process.argv[2];
const client = process.argv[3];
const server = createServer((req, res) => {
  if (req.url === '/client.js')
    return res.setHeader('content-type', 'application/javascript').end(client);
  if (req.url.startsWith('/matrix?')) {
    if (req.url.includes('no-store')) res.setHeader('cache-control', 'no-store');
    return res.setHeader('content-type', 'application/json').end(good);
  }
  if (req.url !== '/config.json' && req.url !== '/build-info.json') {
    return res
      .setHeader('content-type', 'text/html')
      .setHeader(
        'content-security-policy',
        `default-src 'self'; connect-src '${req.url === '/csp' ? 'none' : 'self'}'`
      )
      .end('<!doctype html><title>Control</title>');
  }
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-cynario-fixture-attempt', req.headers['x-cynario-fixture-attempt'] ?? '');
  if (req.url === '/build-info.json') {
    if (req.headers['x-fixture-mode'] === 'held-open') {
      res.write(process.argv[4]);
      return;
    }
    return res.end(
      req.headers['x-fixture-mode'] === 'altered-wire' ? process.argv[4] + ' ' : process.argv[4]
    );
  }
  switch (req.headers['x-fixture-mode']) {
    case 'abort':
    case 'navigation':
      res.write('{');
      return; // The client must interrupt this socket.
    case 'truncated':
      res.setHeader('content-length', good.length + 12);
      res.setHeader('connection', 'close');
      return res.end(good);
    case 'over-limit':
      res.write(good);
      return res.end(' '.repeat(2_000_001));
    case 'invalid':
      return res.end('[]');
    case 'wrong-bytes':
      return res.end(good + ' ');
    case 'wrong-status':
      res.statusCode = 201;
      return res.end(good);
    default:
      return res.end(good);
  }
});
server.listen(0, '127.0.0.1', () => process.send(server.address().port));
process.on('disconnect', () => {
  server.closeAllConnections();
  server.close();
});
