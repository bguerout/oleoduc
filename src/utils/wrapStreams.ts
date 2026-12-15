import {PassThrough, TransformOptions, Writable} from "stream";
import {Duplexer} from "./Duplexer.ts";
import {WritableChain} from "./WritableChain.ts";
import {isReadableStream} from "./isReadableStream.ts";
import {isWritableStream} from "./isWriteableStream.ts";
import {AnyStream} from "../types.ts";

// The chain can finish with its last stream only if that one emits finish once ended:
// a stream of the old API does not, and pipe never ends process.stdout or process.stderr
export function finishesOnceEnded(stream: AnyStream) {
    const candidate = stream as unknown;
    return (
        (stream as {_writableState?: unknown})._writableState !== undefined &&
        candidate !== process.stdout &&
        candidate !== process.stderr
    );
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
