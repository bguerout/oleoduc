import {Duplex, DuplexOptions, Readable, Writable} from "stream";
import {AnyStream} from "../types.ts";
import {closeWithOutput, failChain} from "./chainEvents.ts";
import {pipeChain} from "./pipeChain.ts";

type DuplexerCallback = (error?: Error | null) => void;

// Stands for a chain whose first stream is writable and last stream readable
export class Duplexer extends Duplex {
    private input: Writable;
    private output: Readable & {pause?: Readable["pause"]; resume?: Readable["resume"]};
    private piped: Promise<void>;
    private done = false;

    constructor(streams: AnyStream[], options: DuplexOptions) {
        super(options);
        this.input = streams[0] as Writable;
        this.output = streams[streams.length - 1] as Readable;
        this.piped = new Promise((resolve) => {
            pipeChain(streams, this.input, (error, state) => {
                if (error) {
                    failChain(this, this.input, error, state);
                } else {
                    this.done = true;
                    resolve();
                }
            });
        });
        this.output.on("end", () => this.push(null));
        closeWithOutput(this, this.output, () => this.done && !this.destroyed);
        this.output.on("data", (chunk) => {
            const backpressure = !this.push(chunk);
            // Stryker disable next-line ConditionalExpression: pausing after every chunk only slows the flow down
            if (backpressure) {
                this.output.pause?.();
            }
        });
    }
    _write(chunk: unknown, encoding: BufferEncoding, callback: DuplexerCallback) {
        // The error of the input reaches the chain through pipeline: do not emit it a second time
        this.input.write(chunk, encoding, () => callback());
    }
    _final(callback: DuplexerCallback) {
        this.input.end();
        // Finished once the data has gone through the whole chain, not only through the input
        void this.piped.then(() => callback());
    }
    _read() {
        this.output.resume?.();
    }
    _destroy(error: Error | null, callback: DuplexerCallback) {
        // pipeline destroys the other streams once its first one is destroyed
        if (!this.done) {
            this.input.destroy();
        }
        callback(error);
    }
}
