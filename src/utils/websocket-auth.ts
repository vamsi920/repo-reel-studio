import { socketCredential } from "#/api/hosted-session";

const WEBSOCKET_AUTH_TYPE = "auth";
const WEBSOCKET_SESSION_KEY_FIELD = "session_api_key";

export function sendWebSocketAuth(
  socket: Pick<WebSocket, "send"> & Partial<WebSocket>,
  sessionApiKey: string | null | undefined,
): void {
  if (!sessionApiKey) {
    return;
  }

  socket.send(
    JSON.stringify({
      type: WEBSOCKET_AUTH_TYPE,
      [WEBSOCKET_SESSION_KEY_FIELD]: socketCredential(socket, sessionApiKey),
    }),
  );
}
