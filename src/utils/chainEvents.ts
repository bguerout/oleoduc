import {Writable} from "stream";
import {AnyStream} from "../types.ts";
import {callExternalListeners, hasCallerListener} from "./internalListeners.ts";
import {ErrorState} from "./pipeChain.ts";

type WritableState = {_writableState: {autoDestroy?: boolean}};

// The streams of the chain are already destroyed, and the listeners of the first stream have got the error if it
// emitted it: the chain emits it once, to the listeners it has, and else to nobody but the first stream's. When nobody
// listens at all the error is thrown, as for any stream.
export function failChain(chain: Writable, input: AnyStream, error: Error, state: ErrorState) {
    // Destroyed by its consumer: pipeline reports the premature close of its first stream
    if (chain.destroyed) {
        return;
    }
    let delivered = state.delivered;
    if (!state.errored && hasCallerListener(input, "error")) {
        callExternalListeners(input, "error", error);
        delivered = true;
    }
    chain.destroy(chain.listenerCount("error") > 0 || !delivered ? error : undefined);
}

// Created with autoDestroy: false, the chain never closes by itself: it closes with its last stream, once it is done. A
// chain that has failed is destroyed, and closes then.
export function closeWithOutput(chain: Writable, output: AnyStream, isDone: () => boolean) {
    output.on("close", () => {
        if (!(chain as unknown as WritableState)._writableState.autoDestroy) {
            process.nextTick(() => {
                if (isDone()) {
                    chain.emit("close");
                }
            });
        }
    });
}
