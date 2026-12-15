import {Readable, Writable} from "stream";
import {AnyStream} from "../types.ts";
import {Duplexer} from "./Duplexer.ts";
import {WritableChain} from "./WritableChain.ts";
import {internally} from "./internalListeners.ts";

type ReadableState = {_readableState?: {ended: boolean}};

// A stream destroyed on error does not end the next one: the rest of the chain would never end
function endAfterFailure(readable: Readable, next: Writable) {
    readable.once(
        "error",
        internally(() => {
            readable.once("close", () => {
                // A stream that has pushed its end, such as transformData, still ends the next one once read
                const state = (readable as unknown as ReadableState)._readableState;
                // A stream of the old API has no state: it ends the next one by itself, if it ever does
                if (state && !state.ended) {
                    next.end();
                }
            });
        }),
    );
}

export function pipeStreamsTogether(streams: AnyStream[], wrapper: AnyStream) {
    for (const [i, stream] of streams.entries()) {
        const next = streams[i + 1];
        if (next) {
            // we assume that the oleoduc is correctly configured
            const readable = stream as Readable;
            const writable = next as Writable;
            readable.pipe(writable);
            endAfterFailure(readable, writable);
        }

        if (stream !== wrapper) {
            stream.on(
                "error",
                internally((err: Error) => {
                    if (wrapper instanceof WritableChain) {
                        wrapper.fail(err, stream);
                    } else if (wrapper instanceof Duplexer) {
                        wrapper.fail(err);
                    } else {
                        wrapper.emit("error", err);
                    }
                }),
            );
        }
    }
}
