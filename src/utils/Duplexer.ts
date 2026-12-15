import {Duplex, DuplexOptions, Readable, Writable} from "stream";
import {finishAfter} from "./finishAfter.ts";

type DuplexerCallback = (error?: Error | null) => void;
type StreamState = {_readableState: {autoDestroy?: boolean; endEmitted: boolean}};

function stateOf(stream: unknown) {
    return stream as StreamState;
}

export class Duplexer extends Duplex {
    private input: Writable;
    private output: Readable;
    private outputClosed = false;
    private closeEmitted = false;
    private failed = false;

    constructor(input: Writable, output: Readable, options: DuplexOptions) {
        super(options);
        this.input = input;
        this.output = output;
        this.output.on("end", () => this.push(null));
        this.output.on("close", () => {
            this.outputClosed = true;
            // Without autoDestroy (off by default up to Node 13), a stream never closes by itself: close with the output.
            // With it, close only when the output closes before its end: the chain will never end then
            const closesByItself = stateOf(this)._readableState.autoDestroy;
            if (!closesByItself || !stateOf(this.output)._readableState.endEmitted) {
                this.emit("close");
            }
        });
        this.output.on("data", (chunk) => {
            const backpressure = !this.push(chunk);
            // Stryker disable next-line ConditionalExpression: pausing after every chunk only slows the flow down
            if (backpressure) {
                this.output.pause();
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
        // A chain whose stream has failed will never finish: close once its output has been read
        this.once("end", () => this.emit("close"));
    }
    _write(chunk: unknown, encoding: BufferEncoding, callback: DuplexerCallback) {
        // The error of the input reaches the chain through fail(): do not emit it a second time
        this.input.write(chunk, encoding, () => callback());
    }
    _final(callback: DuplexerCallback) {
        // Finished once the data has gone through the whole chain, not only through the input
        finishAfter(this.output, this.outputClosed, () => callback());
        this.input.end();
    }
    _read() {
        this.output.resume();
    }
}
