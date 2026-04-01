const WebSocket = require('ws');

const wss = new WebSocket.Server({ port: 3000, path: '/ws' });
const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('Device connected. Total clients:', clients.size);

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data);
      console.log('Data received:', msg);

      // Broadcast to all connected clients (dashboard + ESP32)
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify(msg));
        }
      }
    } catch (e) {
      console.log('Invalid message received');
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
    console.log('Client disconnected. Total clients:', clients.size);
  });
});

console.log('WAMS Server running on ws://0.0.0.0:3000/ws');