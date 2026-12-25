'use strict';
/** Optional MongoDB connection. The server never depends on it to boot. */
const mongoose = require('mongoose');
const dns = require('dns');

let connected = false;

async function attemptConnect(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  connected = true;
  console.log('[db] Connected to MongoDB.');
  return true;
}

async function connectDb() {
  const uri = process.env.MONGODB_URI;
  if (!uri || uri.includes('<') || uri.includes('your')) {
    console.log('[db] MONGODB_URI not set — running with persistent in-memory store.');
    return false;
  }
  try {
    return await attemptConnect(uri);
  } catch (err) {
    // Some home/ISP routers refuse Node's DNS (c-ares) queries — Windows'
    // own resolver works but Node gets ECONNREFUSED on the Atlas SRV lookup.
    // Retry once with public DNS resolvers before giving up.
    const dnsLike = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|querySrv|getaddrinfo/i.test(`${err.code || ''} ${err.message}`);
    if (dnsLike) {
      console.warn('[db] System DNS could not resolve Atlas — retrying with public DNS (8.8.8.8, 1.1.1.1)…');
      try {
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        await mongoose.disconnect().catch(() => {});
        return await attemptConnect(uri);
      } catch (err2) {
        console.warn('[db] MongoDB connect failed, continuing in-memory:', err2.message);
        return false;
      }
    }
    console.warn('[db] MongoDB connect failed, continuing in-memory:', err.message);
    return false;
  }
}

module.exports = { connectDb, isConnected: () => connected };
