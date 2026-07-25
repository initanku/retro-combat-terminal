import { io, type Socket } from "socket.io-client";
import { baseURL } from "./axios";

export function connectSocket(token: string): Socket {
  return io(baseURL, {
    auth: { token },
    transports: ["websocket"],
  });
}