import {pipeline} from "stream";
import {AnyStream} from "../types.ts";
import {hasCallerListener, internally} from "./internalListeners.ts";
import {prepareStages} from "./prepareStages.ts";

// A chain that starts with a readable stream is piped by stream.pipeline, and the last stream stands for the chain. If
// a stream fails, pipeline destroys them all (the source included): the last one emits the error.
export function pipeReadableFirst(streams: AnyStream[]) {
    const last = streams[streams.length - 1];

    const listenersBefore = new Set(last.rawListeners("error"));
    let errored = false;
    // Stryker disable next-line BooleanLiteral: the listener below sets it before it is read
    let delivered = false;
    // First, to see the listeners registered with once before they are called
    last.prependListener(
        "error",
        internally(() => {
            errored = true;
            delivered = hasCallerListener(last, "error");
        }),
    );

    pipeline(prepareStages(streams), (err: NodeJS.ErrnoException | null) => {
        if (!err) {
            return;
        }
        if (!errored) {
            // The last stream has been closed without error by its consumer
            if (err.code === "ERR_STREAM_PREMATURE_CLOSE") {
                return;
            }
            // A stream of the readable-stream package 2.x (parallel-transform) drops the error it is destroyed with,
            // and a shielded response is not destroyed
            last.emit("error", err);
        }
        if (!delivered) {
            throw err;
        }
    });
    // The listeners pipeline has registered on the last stream are not the ones of the caller
    for (const listener of last.rawListeners("error")) {
        if (!listenersBefore.has(listener)) {
            internally(listener);
        }
    }

    return last;
}
