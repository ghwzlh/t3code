/* oxlint-disable effecttsgo/global-fetch-in-effect -- The long connection endpoint is fetched with native fetch like the other connector adapters. */
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

/**
 * Lark WebSocket long connection: protobuf `pbbp2.Frame` envelopes carrying JSON events.
 * Events (`method = 1`) are acknowledged with a copy of the frame and payload `{"code":200}`;
 * liveness is a `method = 0` ping every `PingInterval` seconds. Hand-rolled to avoid the
 * ~30 MB Lark SDK dependency.
 */

export class LarkLongConnectionError extends Schema.TaggedError<LarkLongConnectionError>()(
  "LarkLongConnectionError",
  { message: Schema.String },
) {}

export interface LarkFrameHeader {
  readonly key: string;
  readonly value: string;
}

export interface LarkFrame {
  readonly seqId: bigint;
  readonly logId: bigint;
  readonly service: number;
  readonly method: number;
  readonly headers: ReadonlyArray<LarkFrameHeader>;
  readonly payloadEncoding?: string;
  readonly payloadType?: string;
  readonly payload?: Uint8Array;
  readonly logIdNew?: string;
}

const FRAME_METHOD_CONTROL = 0;
const FRAME_METHOD_DATA = 1;
const FRAGMENT_TTL_MS = 10_000;
const DEFAULT_PING_INTERVAL_MS = 120_000;
const DEFAULT_RECONNECT_INTERVAL_MS = 120_000;
const DEFAULT_RECONNECT_NONCE_MS = 30_000;
const INITIAL_RETRY_DELAY_MS = 30_000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown)) as (
  value: unknown,
) => string;

const nowMs = () => DateTime.toEpochMillis(DateTime.nowUnsafe());

function writeVarint(out: Array<number>, input: bigint): void {
  let value = BigInt.asUintN(64, input);
  while (value >= 0x80n) {
    out.push(Number(value & 0x7fn) | 0x80);
    value >>= 7n;
  }
  out.push(Number(value));
}

function writeTag(out: Array<number>, field: number, wireType: number): void {
  writeVarint(out, BigInt((field << 3) | wireType));
}

function writeUint64(out: Array<number>, field: number, value: bigint): void {
  writeTag(out, field, 0);
  writeVarint(out, value);
}

function writeBytes(out: Array<number>, field: number, bytes: Uint8Array): void {
  writeTag(out, field, 2);
  writeVarint(out, BigInt(bytes.length));
  for (const byte of bytes) out.push(byte);
}

function writeString(out: Array<number>, field: number, value: string): void {
  writeBytes(out, field, textEncoder.encode(value));
}

export function encodeLarkFrame(frame: LarkFrame): Uint8Array {
  const out: Array<number> = [];
  writeUint64(out, 1, frame.seqId);
  writeUint64(out, 2, frame.logId);
  writeUint64(out, 3, BigInt(frame.service | 0));
  writeUint64(out, 4, BigInt(frame.method | 0));
  for (const header of frame.headers) {
    const nested: Array<number> = [];
    writeString(nested, 1, header.key);
    writeString(nested, 2, header.value);
    writeBytes(out, 5, Uint8Array.from(nested));
  }
  if (frame.payloadEncoding !== undefined) writeString(out, 6, frame.payloadEncoding);
  if (frame.payloadType !== undefined) writeString(out, 7, frame.payloadType);
  if (frame.payload !== undefined) writeBytes(out, 8, frame.payload);
  if (frame.logIdNew !== undefined) writeString(out, 9, frame.logIdNew);
  return Uint8Array.from(out);
}

function readVarint(
  bytes: Uint8Array,
  start: number,
): { readonly value: bigint; readonly next: number } | null {
  let value = 0n;
  let shift = 0n;
  let index = start;
  while (index < bytes.length && shift < 64n) {
    const byte = bytes[index]!;
    value |= BigInt(byte & 0x7f) << shift;
    index += 1;
    if ((byte & 0x80) === 0) return { value, next: index };
    shift += 7n;
  }
  return null;
}

function decodeHeader(bytes: Uint8Array): LarkFrameHeader | null {
  let key = "";
  let value = "";
  let index = 0;
  while (index < bytes.length) {
    const tag = readVarint(bytes, index);
    if (tag === null) return null;
    index = tag.next;
    const field = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);
    if (wireType === 0) {
      const skipped = readVarint(bytes, index);
      if (skipped === null) return null;
      index = skipped.next;
      continue;
    }
    if (wireType !== 2) return null;
    const length = readVarint(bytes, index);
    if (length === null || length.value > BigInt(bytes.length - length.next)) return null;
    const start = length.next;
    const end = start + Number(length.value);
    const slice = bytes.subarray(start, end);
    index = end;
    if (field === 1) key = textDecoder.decode(slice);
    else if (field === 2) value = textDecoder.decode(slice);
  }
  return { key, value };
}

export function decodeLarkFrame(bytes: Uint8Array): LarkFrame | null {
  let seqId = 0n;
  let logId = 0n;
  let service = 0;
  let method = 0;
  const headers: Array<LarkFrameHeader> = [];
  let payloadEncoding: string | undefined;
  let payloadType: string | undefined;
  let payload: Uint8Array | undefined;
  let logIdNew: string | undefined;
  let index = 0;
  while (index < bytes.length) {
    const tag = readVarint(bytes, index);
    if (tag === null) return null;
    index = tag.next;
    const field = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);
    if (wireType === 0) {
      const read = readVarint(bytes, index);
      if (read === null) return null;
      index = read.next;
      if (field === 1) seqId = read.value;
      else if (field === 2) logId = read.value;
      else if (field === 3) service = Number(BigInt.asIntN(32, read.value));
      else if (field === 4) method = Number(BigInt.asIntN(32, read.value));
      continue;
    }
    if (wireType === 1) {
      if (index + 8 > bytes.length) return null;
      index += 8;
      continue;
    }
    if (wireType === 5) {
      if (index + 4 > bytes.length) return null;
      index += 4;
      continue;
    }
    if (wireType !== 2) return null;
    const length = readVarint(bytes, index);
    if (length === null || length.value > BigInt(bytes.length - length.next)) return null;
    const start = length.next;
    const end = start + Number(length.value);
    const slice = bytes.subarray(start, end);
    index = end;
    if (field === 5) {
      const header = decodeHeader(slice);
      if (header === null) return null;
      headers.push(header);
    } else if (field === 6) payloadEncoding = textDecoder.decode(slice);
    else if (field === 7) payloadType = textDecoder.decode(slice);
    else if (field === 8) payload = slice;
    else if (field === 9) logIdNew = textDecoder.decode(slice);
  }
  return {
    seqId,
    logId,
    service,
    method,
    headers,
    ...(payloadEncoding === undefined ? {} : { payloadEncoding }),
    ...(payloadType === undefined ? {} : { payloadType }),
    ...(payload === undefined ? {} : { payload }),
    ...(logIdNew === undefined ? {} : { logIdNew }),
  };
}

export interface LarkWsEndpoint {
  readonly url: string;
  readonly pingIntervalMs: number;
  readonly reconnectIntervalMs: number;
  readonly reconnectNonceMs: number;
}

export interface LarkLongConnectionConfig {
  readonly baseUrl: string;
  readonly appId: string;
  readonly appSecret: string;
  readonly onEvent: (envelope: unknown) => Effect.Effect<void>;
}

const secondsToMs = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value * 1000 : fallback;

export const fetchLarkWsEndpoint = (
  config: Pick<LarkLongConnectionConfig, "baseUrl" | "appId" | "appSecret">,
) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${config.baseUrl.replace(/\/+$/u, "")}/callback/ws/endpoint`, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: encodeJson({ AppID: config.appId, AppSecret: config.appSecret }),
        signal: AbortSignal.timeout(20_000),
      });
      const payload = (await response.json().catch(() => null)) as {
        code?: number;
        msg?: string;
        data?: {
          URL?: string;
          ClientConfig?: {
            PingInterval?: number;
            ReconnectInterval?: number;
            ReconnectNonce?: number;
          };
        };
      } | null;
      const url = payload?.data?.URL;
      if (!response.ok || payload?.code !== 0 || typeof url !== "string" || url === "") {
        throw new Error(
          `Lark refused the long connection: ${payload?.msg ?? `HTTP ${response.status}`}`,
        );
      }
      const client = payload.data?.ClientConfig;
      return {
        url,
        pingIntervalMs: secondsToMs(client?.PingInterval, DEFAULT_PING_INTERVAL_MS),
        reconnectIntervalMs: secondsToMs(client?.ReconnectInterval, DEFAULT_RECONNECT_INTERVAL_MS),
        reconnectNonceMs: secondsToMs(client?.ReconnectNonce, DEFAULT_RECONNECT_NONCE_MS),
      } satisfies LarkWsEndpoint;
    },
    catch: (cause) =>
      new LarkLongConnectionError({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });

const headerValue = (frame: LarkFrame, key: string): string | undefined =>
  frame.headers.find((header) => header.key === key)?.value;

const serviceIdOf = (url: string): number => {
  const parsed = Number(new URL(url).searchParams.get("service_id") ?? "0");
  return Number.isFinite(parsed) ? parsed : 0;
};

const concatBytes = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.byteLength;
  }
  return combined;
};

const openLarkSocketSession = Effect.fn("LarkLongConnection.openSession")(function* (
  config: LarkLongConnectionConfig,
  endpoint: LarkWsEndpoint,
) {
  const socket = yield* Socket.makeWebSocket(endpoint.url);
  const reader = yield* socket.reader;
  const writer = yield* socket.writer;
  const serviceId = serviceIdOf(endpoint.url);
  let pingIntervalMs = endpoint.pingIntervalMs;

  yield* Effect.forkScoped(
    Effect.gen(function* () {
      while (true) {
        yield* Effect.sleep(Duration.millis(pingIntervalMs));
        yield* writer
          .write(
            encodeLarkFrame({
              seqId: 0n,
              logId: 0n,
              service: serviceId,
              method: FRAME_METHOD_CONTROL,
              headers: [{ key: "type", value: "ping" }],
            }),
          )
          .pipe(Effect.ignore);
      }
    }),
  );

  const fragments = new Map<
    string,
    {
      readonly sum: number;
      readonly parts: Array<Uint8Array | undefined>;
      readonly createdAt: number;
    }
  >();

  const sendReply = Effect.fn("LarkLongConnection.sendReply")(function* (
    frame: LarkFrame,
    code: number,
    costMs: number,
  ) {
    const reply: LarkFrame = {
      seqId: frame.seqId,
      logId: frame.logId,
      service: frame.service,
      method: frame.method,
      headers: [...frame.headers, { key: "biz_rt", value: String(costMs) }],
      ...(frame.payloadEncoding === undefined ? {} : { payloadEncoding: frame.payloadEncoding }),
      ...(frame.payloadType === undefined ? {} : { payloadType: frame.payloadType }),
      ...(frame.logIdNew === undefined ? {} : { logIdNew: frame.logIdNew }),
      payload: textEncoder.encode(encodeJson({ code })),
    };
    yield* writer.write(encodeLarkFrame(reply)).pipe(Effect.ignore);
  });

  const handleEventFrame = Effect.fn("LarkLongConnection.handleEventFrame")(function* (
    frame: LarkFrame,
  ) {
    const messageId = headerValue(frame, "message_id") ?? "";
    const sum = Number(headerValue(frame, "sum"));
    const seq = Number(headerValue(frame, "seq"));
    if (
      messageId === "" ||
      !Number.isInteger(sum) ||
      sum <= 0 ||
      !Number.isInteger(seq) ||
      seq < 0 ||
      seq >= sum
    ) {
      yield* Effect.logWarning("Lark long connection received an invalid event frame", {
        messageId,
        sum,
        seq,
      });
      return;
    }
    const now = nowMs();
    for (const [id, entry] of fragments) {
      if (now - entry.createdAt > FRAGMENT_TTL_MS) fragments.delete(id);
    }
    let entry = fragments.get(messageId);
    if (entry === undefined) {
      entry = {
        sum,
        parts: new Array<Uint8Array | undefined>(sum).fill(undefined),
        createdAt: now,
      };
      fragments.set(messageId, entry);
    } else if (entry.sum !== sum) {
      fragments.delete(messageId);
      yield* Effect.logWarning("Lark long connection received inconsistent event fragments", {
        messageId,
        sum,
        expectedSum: entry.sum,
      });
      return;
    }
    entry.parts[seq] = frame.payload ?? new Uint8Array(0);
    if (entry.parts.some((part) => part === undefined)) return;
    fragments.delete(messageId);
    const merged = concatBytes(entry.parts as ReadonlyArray<Uint8Array>);
    const envelope = decodeJson(textDecoder.decode(merged));
    if (Option.isNone(envelope)) {
      yield* Effect.logWarning("Lark long connection received a non-JSON event", {
        messageId,
      });
      yield* sendReply(frame, 500, 0);
      return;
    }
    const startedAt = nowMs();
    const result = yield* Effect.exit(config.onEvent(envelope.value));
    const costMs = nowMs() - startedAt;
    if (Exit.isFailure(result)) {
      yield* Effect.logWarning("Lark long connection event handler failed", {
        messageId,
      });
    }
    yield* sendReply(frame, Exit.isSuccess(result) ? 200 : 500, costMs);
  });

  const handleFrame = Effect.fn("LarkLongConnection.handleFrame")(function* (frame: LarkFrame) {
    if (frame.method === FRAME_METHOD_CONTROL) {
      if (headerValue(frame, "type") === "pong" && frame.payload !== undefined) {
        const pong = decodeJson(textDecoder.decode(frame.payload));
        if (Option.isSome(pong)) {
          const pingInterval = (pong.value as { PingInterval?: unknown }).PingInterval;
          pingIntervalMs = secondsToMs(pingInterval, pingIntervalMs);
        }
      }
      return;
    }
    if (frame.method !== FRAME_METHOD_DATA) return;
    if (headerValue(frame, "type") !== "event") return;
    yield* handleEventFrame(frame);
  });

  while (true) {
    const chunks = yield* reader.pull;
    for (const chunk of chunks) {
      const bytes = typeof chunk === "string" ? textEncoder.encode(chunk) : chunk;
      const frame = decodeLarkFrame(bytes);
      if (frame === null) continue;
      yield* handleFrame(frame);
    }
  }
}, Effect.scoped);

// Effect drops its listeners before closing a socket that is still connecting, and `ws` then
// emits an `error` nobody handles, which exits the server.
const larkWebSocketConstructor = Layer.effect(
  Socket.WebSocketConstructor,
  Effect.gen(function* () {
    const make = yield* Socket.WebSocketConstructor;
    return (url, options) => {
      const socket = make(url, options);
      socket.addEventListener("error", () => undefined);
      return socket;
    };
  }),
).pipe(Layer.provide(NodeSocket.layerWebSocketConstructor));

export const runLarkLongConnection = Effect.fn("LarkLongConnection.run")(function* (
  config: LarkLongConnectionConfig,
) {
  let retryDelayMs = INITIAL_RETRY_DELAY_MS;
  while (true) {
    const endpoint = yield* fetchLarkWsEndpoint(config).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Lark long connection endpoint request failed", {
          message: error.message,
        }).pipe(Effect.as(null)),
      ),
    );
    let jitterMs = 0;
    if (endpoint !== null) {
      retryDelayMs = Math.min(Math.max(endpoint.reconnectIntervalMs, 1_000), 30_000);
      jitterMs = endpoint.reconnectNonceMs;
      const result = yield* Effect.exit(openLarkSocketSession(config, endpoint));
      if (Exit.isFailure(result)) {
        yield* Effect.logWarning("Lark long connection closed, reconnecting", {
          cause: result.cause,
        });
      } else {
        yield* Effect.logInfo("Lark long connection closed, reconnecting");
      }
    }
    const jitter = jitterMs > 0 ? yield* Random.nextIntBetween(0, jitterMs) : 0;
    yield* Effect.sleep(Duration.millis(retryDelayMs + jitter));
  }
}, Effect.provide(larkWebSocketConstructor));
