/** The parts of `ws` the gateway tests use; the package ships no types. */
declare module "ws" {
  import type { EventEmitter } from "node:events";
  import type { IncomingMessage, Server } from "node:http";

  export class WebSocket extends EventEmitter {
    constructor(
      url: string,
      options?: { origin?: string; headers?: Record<string, string> },
    );
    send(data: string): void;
    terminate(): void;
    on(event: "close", listener: (code: number) => void): this;
    on(event: "message", listener: (data: Buffer) => void): this;
    on(event: "open", listener: (value?: unknown) => void): this;
    on(event: "error", listener: (error: Error) => void): this;
  }

  export class WebSocketServer extends EventEmitter {
    constructor(options: { server: Server });
    clients: Set<WebSocket>;
    on(
      event: "connection",
      listener: (socket: WebSocket, request: IncomingMessage) => void,
    ): this;
  }
}
