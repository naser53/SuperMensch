// The base of the server's two kinds of object (server/worker.js: Lobby and GameRoom): each has
// its own storage and devices (ctx, made by server/node/runtime.mjs) and the server's settings (env).
export class StoredObject {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
}
