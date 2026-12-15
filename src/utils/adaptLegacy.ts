import {Duplex, Stream, finished} from "stream";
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

    const onData = (chunk: unknown) => {
        if (!adapter.push(chunk)) {
            legacy.pause?.();
        }
    };
    const onEnd = () => {
        ended = true;
        adapter.push(null);
        // A stream that only emits end once it is ended has finished
        release();
    };
    const onError = (err: Error) => adapter.destroy(err);
    const onClose = () => {
        // A stream closed while the chain still waits for its end or expects its data is not complete
        if ((readable && !ended) || (writable && !adapter.writableEnded)) {
            adapter.destroy();
        }
        release();
    };

    // Nobody reads what the last stream emits: it is not taken, or the stream would be paused for good
    if (readable) {
        legacy.on("data", onData);
        legacy.on("end", onEnd);
    }
    legacy.on("error", onError);
    legacy.on("close", onClose);
    // What the stream emits once the chain is done is for its own listeners
    finished(adapter, {readable, writable}, () => {
        legacy.off("data", onData);
        legacy.off("end", onEnd);
        legacy.off("error", onError);
        legacy.off("close", onClose);
    });

    return adapter;
}
