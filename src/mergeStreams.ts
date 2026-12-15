import {PassThrough, Readable, Transform, StreamOptions} from "stream";
import {decorateWithAsyncIterator} from "./utils/decorateWithAsyncIterator.ts";
import {parseArgs} from "./utils/parseArgs.ts";

export function mergeStreams(
    ...args:
        | [...streams: NodeJS.ReadableStream[]]
        | [...streams: NodeJS.ReadableStream[], options: StreamOptions<Transform>]
): NodeJS.ReadableStream {
    const {params: streams, options} = parseArgs(args);
    const last = streams[streams.length - 1];
    const held: Readable[] = [];
    const passThrough = new PassThrough({
        ...options,
        destroy(error, callback) {
            // The streams it merges are of no use anymore
            held.forEach((stream) => stream.destroy());
            callback(error);
        },
    });
    passThrough.setMaxListeners(0);
    let cpt = streams.length;

    if (cpt === 0) {
        passThrough.end();
    }

    // A stream function that throws or rejects fails the stream
    streams.forEach((s) => pipeStream(s).catch((e: Error) => passThrough.emit("error", e)));

    async function pipeStream(obj: unknown) {
        const stream = typeof obj === "function" ? await obj() : obj;
        // A stream function that resolves once the stream is destroyed
        if (passThrough.destroyed) {
            return stream.destroy();
        }
        held.push(stream);
        stream.on("error", (e: Error) => {
            if (!passThrough.destroyed) {
                passThrough.emit("error", e);
            }
        });
        stream.once("end", () => {
            if (--cpt === 0) {
                passThrough.end();
            }
        });

        stream.pipe(passThrough, {end: false});
    }

    if (last && last.readable) {
        decorateWithAsyncIterator(passThrough);
    }

    return passThrough;
}
