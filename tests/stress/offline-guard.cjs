// Loaded before the app by the offline test: records and refuses every attempt to reach the network
const fs = require('fs');
const net = require('net');
const { app } = require('electron');

const log = (line) => fs.appendFileSync(process.env.WRRITER_NETWORK_LOG, line + '\n');
const LOCAL = /^(localhost|127\.|::1|\\\\\.\\pipe)/i;

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === 'object' && first ? (first.path ? '' : first.host ?? 'localhost') : (args[1] ?? '');
  if (host && !LOCAL.test(String(host))) log(`socket ${host}`);
  return connect.apply(this, args);
};

app.on('session-created', (session) => {
  session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, done) => {
    log(`request ${details.url}`);
    done({ cancel: true });
  });
});
log('guard loaded');
