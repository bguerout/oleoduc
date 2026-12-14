import {Duplex, DuplexOptions, Readable, Writable} from "stream";

type DuplexerCallback = (error?: Error | null) => void;
type StreamState = {
    _readableState: {autoDestroy?: boolean; endEmitted: boolean};
    _writableState?: {finished: boolean};
};

function stateOf(stream: unknown) {
    return stream as StreamState;
}

export class Duplexer extends Duplex {
    private input: Writable;
    private output: Readable;
    private outputClosed = false;

    constructor(input: Writable, output: Readable, options: DuplexOptions) {
        super(options);
        this.input = input;
        this.output = output;
        this.output.on("end", () => this.push(null));
        this.output.on("close", () => {
            this.outputClosed = true;
            // Without autoDestroy (off by default up to Node 13), a stream never closes by itself: close with the output.
            // With it, close only when the output closes before its end: the chain will never end then
            if (!stateOf(this)._readableState.autoDestroy || !stateOf(this.output)._readableState.endEmitted) {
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
    _write(chunk: unknown, encoding: BufferEncoding, callback: DuplexerCallback) {
        this.input.write(chunk, encoding, callback);
    }
    _final(callback: DuplexerCallback) {
        // Finished once the data has gone through the whole chain, not only through the input,
        // or once the output has been closed: it will never finish then
        let called = false;
        const done = () => {
            if (!called) {
                called = true;
                callback();
            }
        };
        const outputState = stateOf(this.output)._writableState;
        if (this.outputClosed || (outputState && outputState.finished)) {
            done();
        } else {
            this.output.once("finish", done);
            this.output.once("close", done);
        }
        this.input.end();
    }
    _read() {
        this.output.resume();
    }
}
