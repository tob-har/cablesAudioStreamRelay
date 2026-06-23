import { DurableObject } from "cloudflare:workers";
import {
  MAX_LISTENERS,
  parseClient,
  parseSignal,
  secretsEqual,
  signalAllowed,
  tokenPattern,
} from "./protocol.js";

// The relay is reached cross-origin from cables patches, so every JSON
// response is CORS-open. WebSocket upgrades are not subject to CORS; only the
// plain GET room-status response needs these headers.
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,OPTIONS",
  "access-control-allow-headers": "content-type",
};

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS },
  });
}

function state(socket) {
  return socket.deserializeAttachment();
}

function peer(socket) {
  const { clientId, role, mode } = state(socket);
  return { clientId, role, mode };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const room = url.pathname.match(/^\/room\/([a-zA-Z0-9_-]{43})$/)?.[1];
    if (!room) return json({ error: "Not found" }, 404);

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ publisher: await env.ROOMS.getByName(room).hasPublisher() });
    }

    // Publishing is gated by a single shared password when one is configured.
    // Listening is always open. With no PUBLISH_PASSWORD secret set, publishing
    // is open too (convenient for local testing; set the secret before exposing
    // the Worker).
    if (url.searchParams.get("role") === "publisher" && env.PUBLISH_PASSWORD) {
      const pass = url.searchParams.get("pass") || "";
      if (!(await secretsEqual(env.PUBLISH_PASSWORD, pass))) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        return json({ error: "Wrong publish password" }, 403);
      }
    }

    return env.ROOMS.getByName(room).fetch(request);
  },
};

export class SignalingRoom extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const room = url.pathname.split("/").at(-1);
    const client = parseClient(url);
    if (!tokenPattern.test(room || "") || !client) return json({ error: "Invalid room or client" }, 400);

    const sockets = this.ctx.getWebSockets();
    if (sockets.some((socket) => state(socket)?.clientId === client.clientId)) {
      return json({ error: "Client ID already connected" }, 409);
    }
    if (client.role === "publisher" && sockets.some((socket) => state(socket)?.role === "publisher")) {
      return json({ error: "A publisher is already connected" }, 409);
    }
    if (client.role === "listener" && sockets.filter((socket) => state(socket)?.role === "listener").length >= MAX_LISTENERS) {
      return json({ error: "Listener limit reached" }, 429);
    }

    const pair = new WebSocketPair();
    const [browser, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ clientId: client.clientId, role: client.role, mode: client.mode, room });
    server.send(JSON.stringify({ type: "ready", peers: sockets.map(peer) }));
    this.broadcast({ type: "peer-joined", peer: peer(server) }, server);
    return new Response(null, { status: 101, webSocket: browser });
  }

  async webSocketMessage(socket, rawMessage) {
    const message = parseSignal(rawMessage);
    if (!message) return socket.send(JSON.stringify({ type: "error", message: "Invalid signaling message" }));
    const sender = state(socket);
    const target = this.ctx.getWebSockets().find((candidate) => state(candidate)?.clientId === message.to);
    const receiver = target && state(target);
    if (!target || !receiver || !signalAllowed(sender.role, receiver.role, message.type)) {
      return socket.send(JSON.stringify({ type: "error", message: "Invalid signaling target" }));
    }
    target.send(JSON.stringify({
      type: "signal",
      from: sender.clientId,
      signalType: message.type,
      payload: message.payload,
    }));
  }

  async webSocketClose(socket) {
    this.broadcast({ type: "peer-left", peer: peer(socket) }, socket);
  }

  async webSocketError(socket) {
    this.broadcast({ type: "peer-left", peer: peer(socket) }, socket);
  }

  broadcast(message, excluded) {
    const value = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) if (socket !== excluded) socket.send(value);
  }

  hasPublisher() {
    return this.ctx.getWebSockets().some((socket) => state(socket)?.role === "publisher");
  }
}
