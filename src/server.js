const os = require('os');
const express = require('express'); // Kept for Vercel Node backend framework detection
const config = require('./config');
const { createAppSync } = require('./appFactory');

function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    if (/wsl|vethernet|hyper-v|docker|vmware|virtualbox/i.test(name)) continue;
    for (const addr of addrs || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

const appCtx = createAppSync();
appCtx.initAdapter().then((adapterMode) => {
  if (require.main === module) {
    appCtx.httpServer.listen(config.PORT, '0.0.0.0', () => {
      const lanUrls = getLanUrls(config.PORT);
      console.log(`SoundWave running at http://localhost:${config.PORT} (sync adapter: ${adapterMode})`);
      lanUrls.forEach((u) => console.log(`Network (Mobile/LAN): ${u}`));
    });
  }
}).catch((err) => {
  console.error('Failed to initialize SoundWave sync adapter:', err);
  if (require.main === module) process.exit(1);
});

// Export the HTTP server (Express + Socket.io WebSocket upgrades) for Vercel Functions
module.exports = appCtx.httpServer;
module.exports.app = appCtx.app;
module.exports.express = express;
