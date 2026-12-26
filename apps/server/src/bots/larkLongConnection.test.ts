// oxlint-disable effecttsgo/node-builtin-import -- The fake Lark endpoint needs a local HTTP server.
import * as NodeHttp from "node:http";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import {
  decodeLarkFrame,
  encodeLarkFrame,
  fetchLarkWsEndpoint,
  LarkLongConnectionError,
  runLarkLongConnection,
} from "./larkLongConnection.ts";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const bytesOf = (data: unknown): Uint8Array => {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return Uint8Array.from(data as ReadonlyArray<number>);
  return new Uint8Array();
};

const listen = (server: NodeHttp.Server) =>
  new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") reject(new Error("Missing port"));
      else resolve(address.port);
    });
  });

it("round-trips Lark frames including 64-bit ids and optional fields", () => {
  const frame = {
    seqId: 42n,
    logId: 0x1234_5678_9abc_def0n,
    service: 7,
    method: 1,
    headers: [
      { key: "type", value: "event" },
      { key: "message_id", value: "m1" },
    ],
    payloadEncoding: "json",
    payloadType: "event",
    payload: textEncoder.encode('{"ok":true}'),
    logIdNew: "log-new",
  };
  expect(decodeLarkFrame(encodeLarkFrame(frame))).toEqual(frame);
  expect(
    decodeLarkFrame(
      encodeLarkFrame({
        seqId: 0n,
        logId: 0n,
        service: 0,
        method: 0,
        headers: [{ key: "type", value: "ping" }],
      }),
    ),
  ).toEqual({
    seqId: 0n,
    logId: 0n,
    service: 0,
    method: 0,
    headers: [{ key: "type", value: "ping" }],
  });
  expect(decodeLarkFrame(Uint8Array.of(0xff))).toBeNull();
});

it.live("long connection receives fragmented events, sends replies and pings", () =>
  Effect.gen(function* () {
    const pingSeen = Promise.withResolvers<{ readonly service: number }>();
    const replySeen = Promise.withResolvers<{
      readonly seqId: bigint;
      readonly payload: string;
      readonly bizRt: string | undefined;
    }>();
    const wsServer = new NodeWS.WebSocketServer({ port: 0 });
    yield* Effect.addFinalizer(() =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            for (const client of wsServer.clients) client.terminate();
            wsServer.close(() => resolve());
          }),
      ),
    );
    if (!wsServer.address())
      yield* Effect.promise(
        () => new Promise<void>((resolve) => wsServer.once("listening", resolve)),
      );
    const wsAddress = wsServer.address();
    if (typeof wsAddress !== "object" || wsAddress === null) throw new Error("Missing ws port");

    const envelope = JSON.stringify({
      schema: "2.0",
      header: { event_type: "im.message.receive_v1", app_id: "cli_test" },
      event: {
        sender: { sender_type: "user", sender_id: { open_id: "ou_1" } },
        message: {
          chat_id: "oc_chat1",
          message_type: "text",
          content: JSON.stringify({ text: "hello" }),
        },
      },
    });
    const splitAt = Math.floor(envelope.length / 2);
    const parts = [envelope.slice(0, splitAt), envelope.slice(splitAt)];

    wsServer.on("connection", (socket) => {
      const header = (
        frame: { headers: ReadonlyArray<{ key: string; value: string }> },
        key: string,
      ) => frame.headers.find((item) => item.key === key)?.value;
      for (const [index, part] of parts.entries()) {
        socket.send(
          encodeLarkFrame({
            seqId: BigInt(index + 1),
            logId: 99n,
            service: 0,
            method: 1,
            headers: [
              { key: "type", value: "event" },
              { key: "message_id", value: "m1" },
              { key: "sum", value: "2" },
              { key: "seq", value: String(index) },
              { key: "trace_id", value: "trace-1" },
            ],
            payload: textEncoder.encode(part),
          }),
        );
      }
      socket.on("message", (data) => {
        const frame = decodeLarkFrame(bytesOf(data));
        if (frame === null) return;
        const type = header(frame, "type");
        if (frame.method === 0 && type === "ping") pingSeen.resolve({ service: frame.service });
        if (frame.method === 1) {
          replySeen.resolve({
            seqId: frame.seqId,
            payload: textDecoder.decode(frame.payload ?? new Uint8Array()),
            bizRt: header(frame, "biz_rt"),
          });
        }
      });
    });

    const httpServer = NodeHttp.createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => {
        body += String(chunk);
      });
      request.on("end", () => {
        if (request.method !== "POST" || request.url !== "/callback/ws/endpoint") {
          response.writeHead(404).end();
          return;
        }
        const parsed = JSON.parse(body) as { AppID?: string; AppSecret?: string };
        if (parsed.AppID !== "cli_test" || parsed.AppSecret !== "secret") {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ code: 10003, msg: "invalid credentials" }));
          return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            code: 0,
            data: {
              URL: `ws://127.0.0.1:${wsAddress.port}/ws?device_id=d1&service_id=42`,
              ClientConfig: {
                PingInterval: 0.05,
                ReconnectInterval: 1,
                ReconnectNonce: 0,
              },
            },
          }),
        );
      });
    });
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => new Promise<void>((resolve) => httpServer.close(() => resolve()))),
    );
    const httpPort = yield* Effect.promise(() => listen(httpServer));

    const baseUrl = `http://127.0.0.1:${httpPort}`;
    const error = yield* fetchLarkWsEndpoint({
      baseUrl,
      appId: "cli_test",
      appSecret: "wrong",
    }).pipe(Effect.flip);
    expect(error).toBeInstanceOf(LarkLongConnectionError);
    expect(error.message).toContain("invalid credentials");

    const received: Array<unknown> = [];
    const fiber = yield* runLarkLongConnection({
      baseUrl,
      appId: "cli_test",
      appSecret: "secret",
      onEvent: (value) =>
        Effect.sync(() => {
          received.push(value);
        }),
    }).pipe(Effect.forkChild);
    const reply = yield* Effect.promise(() => replySeen.promise);
    const ping = yield* Effect.promise(() => pingSeen.promise);
    yield* Fiber.interrupt(fiber);

    expect(reply).toEqual({ seqId: 2n, payload: '{"code":200}', bizRt: expect.any(String) });
    expect(ping).toEqual({ service: 42 });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ header: { event_type: "im.message.receive_v1" } });
  }),
);
