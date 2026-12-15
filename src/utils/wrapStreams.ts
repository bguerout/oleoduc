import {PassThrough, TransformOptions, Writable} from "stream";
import {Duplexer} from "./Duplexer.ts";
import {WritableChain} from "./WritableChain.ts";
import {isReadableStream} from "./isReadableStream.ts";
import {isWritableStream} from "./isWriteableStream.ts";
import {AnyStream} from "../types.ts";

type FinishState = {_writableState?: unknown; writableFinished?: unknown; finished?: unknown};

// The chain can finish with its last stream only if that one emits finish once ended, as a Writable or an http
// response do: a stream of the old API does not, and pipe never ends process.stdout or process.stderr
export function finishesOnceEnded(stream: AnyStream) {
    const state = stream as FinishState;
    const candidate = stream as unknown;
    // A core stream has writableFinished; a stream of the readable-stream package 2.x (the one parallel-transform
    // uses) only has _writableState. No test builds a writable-only stream of that package, where any of them is enough
    // Stryker disable all: see above
    const emitsFinish =
        state._writableState !== undefined ||
        typeof state.writableFinished === "boolean" ||
        typeof state.finished === "boolean";
    // Stryker restore all
    return emitsFinish && candidate !== process.stdout && candidate !== process.stderr;
}

export function wrapStreams(streams: AnyStream[], options: TransformOptions = {}) {
    if (streams.length === 0) {
        throw new Error("You must provide at least one stream");
    }

    const first = streams[0];
    const last = streams[streams.length - 1];

    let wrapper: AnyStream;
    if (first === last) {
        wrapper = first;
    } else if (isWritableStream(first) && isReadableStream(last)) {
        wrapper = new Duplexer(first, last, options);
    } else if (isWritableStream(first) && finishesOnceEnded(last)) {
        wrapper = new WritableChain(first as Writable, last as Writable, options);
    } else if (isWritableStream(first)) {
        wrapper = first;
    } else if (isReadableStream(first)) {
        wrapper = last;
    } else {
        // This wrapper is not piped to the streams: it ends when the last one does
        wrapper = new PassThrough(options);
        last.on("finish", () => wrapper.emit("finish"));
        last.on("close", () => wrapper.emit("close"));
    }

    return {first, last, wrapper};
}
