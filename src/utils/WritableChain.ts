import {Writable, WritableOptions} from "stream";
import {finishAfter, hasFinished} from "./finishAfter.ts";
import {callExternalListeners, hasExternalListener} from "./internalListeners.ts";

type DoneCallback = (error?: Error | null) => void;
type WritableState = {_writableState?: {autoDestroy?: boolean}};

function stateOf(stream: unknown) {
    return (stream as WritableState)._writableState;
}

// Stands for a chain whose first stream is writable and last stream only writable:
// it finishes once the last stream has finished, not only the first one
export class WritableChain extends Writable {
    private input: Writable;
    private output: Writable;
    private outputClosed = false;
    private closeEmitted = false;
    private failed = false;

    constructor(input: Writable, output: Writable, options: WritableOptions) {
        super(options);
        this.input = input;
        this.output = output;
        // The first stream can be fed by a stream piped into it, not through the chain: end with it then
        // Ending it again when it was ended first has no effect
        this.input.on("finish", () => this.end());
        this.output.on("close", () => {
            this.outputClosed = true;
            // Without autoDestroy (off by default up to Node 13), a stream never closes by itself: close with the output.
            // With it, close only when the output closes before it has finished: the chain will never finish then
            if (!stateOf(this)!.autoDestroy || !hasFinished(this.output)) {
                this.emit("close");
            }
        });
    }
    emit(event: string | symbol, ...args: unknown[]) {
        // A chain whose stream has failed has not delivered every chunk: it never finishes
        if (event === "finish" && this.failed) {
            // Stryker disable next-line BooleanLiteral: nothing reads what emit returns for finish
            return false;
        }
        // close comes either from the output or from autoDestroy: emit it once
        if (event === "close") {
            if (this.closeEmitted) {
                // Stryker disable next-line BooleanLiteral: nothing reads what emit returns for close
                return false;
            }
            this.closeEmitted = true;
        }
        return super.emit(event, ...args);
    }
    fail(error: Error, source: unknown) {
        this.failed = true;
        if (this.listenerCount("error") > 0 || !hasExternalListener(this.input, "error")) {
            this.emit("error", error);
        } else if (source !== this.input) {
            // Nobody listens to the chain, which its caller may not even keep. As in 0.9.x, where the chain was its
            // first stream, the listeners of the first stream get the error; they already got its own errors
            callExternalListeners(this.input, "error", error);
        }
        // A chain whose stream has failed may never finish: close once its last stream has finished or closed
        finishAfter(this.output, this.outputClosed, () => this.emit("close"));
    }
    _write(chunk: unknown, encoding: BufferEncoding, callback: DoneCallback) {
        // The error of the input reaches the chain through fail(): do not emit it a second time
        this.input.write(chunk, encoding, () => callback());
    }
    _final(callback: DoneCallback) {
        finishAfter(this.output, this.outputClosed, () => callback());
        this.input.end();
    }
}
