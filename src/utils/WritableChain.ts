import {Writable, WritableOptions} from "stream";
import {AnyStream} from "../types.ts";
import {closeWithOutput, failChain} from "./chainEvents.ts";
import {pipeChain} from "./pipeChain.ts";

type DoneCallback = (error?: Error | null) => void;

// Stands for a chain whose first stream is writable and last stream only writable:
// it finishes once the last stream has finished, not only the first one
export class WritableChain extends Writable {
    private input: Writable;
    private done = false;
    private piped: Promise<void>;

    constructor(streams: AnyStream[], options: WritableOptions) {
        super(options);
        this.input = streams[0] as Writable;
        this.piped = new Promise((resolve) => {
            pipeChain(streams, this.input, (error, state) => {
                if (error) {
                    failChain(this, this.input, error, state);
                } else {
                    this.done = true;
                    resolve();
                    // The first stream can be fed by a stream piped into it, not through the chain: end with it then
                    this.end();
                }
            });
        });
        closeWithOutput(this, streams[streams.length - 1], () => this.done && !this.destroyed);
    }
    _write(chunk: unknown, encoding: BufferEncoding, callback: DoneCallback) {
        // The error of the input reaches the chain through pipeline: do not emit it a second time
        this.input.write(chunk, encoding, () => callback());
    }
    _final(callback: DoneCallback) {
        this.input.end();
        void this.piped.then(() => callback());
    }
    _destroy(error: Error | null, callback: DoneCallback) {
        // pipeline destroys the other streams once its first one is destroyed
        if (!this.done) {
            this.input.destroy();
        }
        callback(error);
    }
}
