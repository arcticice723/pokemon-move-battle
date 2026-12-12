// Vercel's WebSocket endpoint for Scattergories.
// Export the HTTP server so Vercel can forward WebSocket upgrade requests.
"use strict";
const http = require("http");
const { Server } = require("socket.io");
const server = http.createServer();
const io = new Server(server, {
  path: "/api/scatter/socket.io",
  transports: ["websocket"],
  cors: { origin: false }
});
require("../scatter-room")(io);
module.exports = server;
