import {Duplex, Stream} from "stream";
import {AnyStream} from "../types.ts";

type LegacyStream = Stream & {
    write: (chunk: unknown) => boolean;
    end: () => void;
    pause?: () => void;
    resume?: () => void;
    destroy?: () => void;
};

// A stream of the old API (the `through` package, slow-stream...) only emits events: it has no state, and no finish
export function isLegacy(stream: AnyStream) {
    const state = stream as {_readableState?: unknown; _writableState?: unknown};
    return state._readableState === undefined && state._writableState === undefined;
}

// stream.pipeline knows how a stream of the old API starts and ends only partly: this stream gives it the events it
// waits for. It stands for the stream in the chain, the one the caller gave is not touched otherwise.
export function adaptLegacy(stream: AnyStream, {readable, writable}: {readable: boolean; writable: boolean}) {
    const legacy = stream as unknown as LegacyStream;
    let ended = false;
    let release = () => {};

    const adapter = new Duplex({
        objectMode: true,
        read() {
            legacy.resume?.();
        },
        write(chunk, _encoding, callback) {
            if (legacy.write(chunk) === false) {
                legacy.once("drain", () => callback());
            } else {
                callback();
            }
        },
        final(callback) {
            // The stream of the old API has finished once it has closed, or told it has: a stream can do both
            let released = false;
            release = () => {
                if (!released) {
                    released = true;
                    callback();
                }
            };
            legacy.once("finish", release);
            legacy.end();
        },
        destroy(err, callback) {
            legacy.destroy?.();
            callback(err);
        },
    });

    legacy.on("data", (chunk) => {
        if (!adapter.push(chunk)) {
            legacy.pause?.();
        }
    });
    legacy.on("end", () => {
        ended = true;
        adapter.push(null);
    });
    legacy.on("error", (err) => adapter.destroy(err));
    legacy.on("close", () => {
        // A stream closed while the chain still waits for its end or expects its data is not complete
        if ((readable && !ended) || (writable && !adapter.writableEnded)) {
            adapter.destroy();
        }
        release();
    });

    return adapter;
}
