import {TransformOptions} from "stream";
import {Duplexer} from "./Duplexer.ts";
import {WritableChain} from "./WritableChain.ts";
import {isReadableStream} from "./isReadableStream.ts";
import {isLegacy} from "./adaptLegacy.ts";
import {AnyStream} from "../types.ts";

// A stream of the old API has no read(): it is readable when it says so
function emitsData(stream: AnyStream) {
    return isReadableStream(stream) || (isLegacy(stream) && (stream as {readable?: boolean}).readable === true);
}

// The stream that stands for a chain whose first stream is writable: it is piped by pipeline
export function wrapStreams(streams: AnyStream[], options: TransformOptions = {}) {
    if (streams.length === 0) {
        throw new Error("You must provide at least one stream");
    }

    const first = streams[0];
    const last = streams[streams.length - 1];

    if (first === last) {
        return first;
    }
    return emitsData(last) ? new Duplexer(streams, options) : new WritableChain(streams, options);
}
