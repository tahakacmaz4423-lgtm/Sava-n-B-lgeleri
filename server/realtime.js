'use strict';
// Server-Sent Events: sunucudan istemciye canlı güncellemeler (sohbet, savaş, harita...)
const clients = new Set();

function connect(req, res, user) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  const client = { res, userId: user.id };
  clients.add(client);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(client);
  });
}

function send(client, type, data) {
  client.res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

// filter(userId) => true ise gönderilir
function broadcast(type, data, filter) {
  for (const c of clients) if (!filter || filter(c.userId)) send(c, type, data);
}

function toUser(userId, type, data) {
  for (const c of clients) if (c.userId === userId) send(c, type, data);
}

const onlineCount = () => new Set([...clients].map((c) => c.userId)).size;

module.exports = { connect, broadcast, toUser, onlineCount };
