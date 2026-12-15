import {Readable, Transform, TransformOptions, TransformCallback} from "stream";

export type TransformStreamCallback<TInput, TOutput extends NodeJS.ReadableStream> = (
    data: TInput,
) => Promise<TOutput> | TOutput;

class TransformStream<TInput, TOutput extends NodeJS.ReadableStream> extends Transform {
    private callback: TransformStreamCallback<TInput, TOutput>;
    private _current: NodeJS.ReadableStream | null;
    private returned: Readable | null = null;

    constructor(callback: TransformStreamCallback<TInput, TOutput>, options?: TransformOptions) {
        super(options);
        this.callback = callback;
        this._current = null;
    }

    _transform(chunk: TInput, encoding: BufferEncoding, cb: TransformCallback) {
        Promise.resolve(this.callback(chunk))
            .then((stream) => {
                // A callback that resolves once the stream is destroyed
                if (this.destroyed) {
                    return (stream as Readable).destroy();
                }
                this.returned = stream as Readable;
                stream.on("error", (err: Error) => {
                    if (!this.destroyed) {
                        this.emit("error", err);
                    }
                });
                stream.on("data", (data) => {
                    this._current = stream;
                    const backpressure = !this.push(data);
                    // Pausing after every chunk only slows the flow down
                    // Stryker disable next-line ConditionalExpression: see above
                    if (backpressure) {
                        stream.pause();
                    }
                });
                stream.on("end", () => {
                    this._current = null;
                    this.returned = null;
                    cb();
                });
            })
            .catch(cb);
    }

    _destroy(error: Error | null, callback: TransformCallback) {
        // The stream its callback returned is of no use anymore
        this.returned?.destroy();
        super._destroy(error, callback);
    }

    _read(size: number) {
        if (this._current) {
            //Ensure every chunks has been consumed from the previous transform
            this._current.resume();
        }
        super._read(size);
    }
}

export function transformStream<TInput, TOutput extends NodeJS.ReadableStream>(
    callback: TransformStreamCallback<TInput, TOutput>,
    options: TransformOptions = {},
) {
    return new TransformStream(callback, {objectMode: true, ...options});
}
