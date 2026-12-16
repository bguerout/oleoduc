import {AnyStream} from "../types.ts";
import {pipeChain} from "./pipeChain.ts";

// A chain that starts with a readable stream is piped by stream.pipeline, and the last stream stands for the chain. If
// a stream fails, pipeline destroys them all (the source included): the last one emits the error.
export function pipeReadableFirst(streams: AnyStream[]) {
    const last = streams[streams.length - 1];

    pipeChain(streams, last, (err, state) => {
        if (!err) {
            return;
        }
        if (!state.errored) {
            // The last stream has been closed without error by its consumer: no other stream has closed before it
            if (state.closedFirst) {
                return;
            }
            // A stream of the readable-stream package 2.x (parallel-transform) drops the error it is destroyed with,
            // and a shielded response is not destroyed
            last.emit("error", err);
        }
        if (!state.delivered) {
            throw err;
        }
    });

    return last;
}
