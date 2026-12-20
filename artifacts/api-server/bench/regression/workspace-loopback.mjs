// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Guard the child and its launcher before application imports. No argument,
// credential or model payload leaves this disposable test.
import { Socket, Server } from "node:net";
import { isLoopback } from "./local-only.mjs";

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  if (!isLoopback(args)) throw Error("Worker attempted a non-loopback connection");
  return Reflect.apply(connect, this, args);
};
const listen = Server.prototype.listen;
Server.prototype.listen = function (...args) {
  if (args[0]?.host !== "127.0.0.1" && args[1] !== "127.0.0.1")
    throw Error("Worker attempted a non-loopback bind");
  return Reflect.apply(listen, this, args);
};
