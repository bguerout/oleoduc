import {Writable, WritableOptions} from "stream";
import {finishAfter} from "./finishAfter.ts";

type DoneCallback = (error?: Error | null) => void;
type WritableState = {_writableState?: {autoDestroy?: boolean; finished: boolean}};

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
            const outputState = stateOf(this.output);
            if (!stateOf(this)!.autoDestroy || !(outputState && outputState.finished)) {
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
    fail(error: Error) {
        this.failed = true;
        this.emit("error", error);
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
