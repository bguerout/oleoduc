import {WritableOptions, Writable} from "stream";

export type WriteDataOptions = {parallel?: number};
export type WriteDataCallback<TInput> = (data: TInput) => void | unknown;

type ParallelOnWrite<TInput> = (chunk: TInput, callback: (e?: Error | null) => void) => void;
type ParallelOnDrain = () => void;
type ErrorState = {_writableState: {errorEmitted: boolean}};

class ParallelWrite<TInput> extends Writable {
    private _maxParallel: number;
    private _onWrite: ParallelOnWrite<TInput>;
    private _flushed: boolean;
    private _running: number;
    private _ondrain: ParallelOnDrain | null;

    constructor(maxParallel: number, opts: WritableOptions, onWrite: ParallelOnWrite<TInput>) {
        // Only sizes the buffer of pending writes, nothing visible
        // Stryker disable next-line LogicalOperator,MethodExpression: see above
        super({...opts, highWaterMark: opts.highWaterMark || Math.max(maxParallel, 16)});
        this._maxParallel = maxParallel;
        this._onWrite = onWrite;
        this._flushed = false;
        this._running = 0;
        this._ondrain = null;
    }

    _destroy(err: Error | null) {
        // Emitted at once: Node 13 and previous unpipe a stream on close, and a write in between would fail
        if (err) {
            // Marked as Node does: Node 13 and previous emit the error again when destroyed a second time with it,
            // as stream.pipeline does. Stryker runs on recent versions only, which never do
            // Stryker disable next-line BooleanLiteral,AssignmentExpression: see above
            (this as unknown as ErrorState)._writableState.errorEmitted = true;
            try {
                this.emit("error", err);
            } catch (e) {
                // Nobody listens: recent versions ignore an error thrown in _destroy. Throw it out of it, as a native
                // stream does, so that it is not lost
                process.nextTick(() => {
                    throw e;
                });
            }
        }
        this.emit("close");
    }

    _write(chunk: TInput, enc: BufferEncoding, callback: ParallelOnDrain) {
        this._running++;

        this._onWrite(chunk, (err) => {
            // Once destroyed, recent versions (the only ones Stryker runs on) ignore a second destroy and a write callback
            // Stryker disable next-line ConditionalExpression: see above
            if (this.destroyed) return;
            if (err) {
                // _destroy emits the error, once even when a listener destroys the stream with it
                this.destroy(err);
                return;
            }
            // Nothing is emitted by a writable: a write that ends frees a slot, whatever its position
            this._running--;
            this._drain();
        });

        if (this._running < this._maxParallel) return callback();
        this._ondrain = callback;
    }

    _final(callback: ParallelOnDrain) {
        this._flushed = true;
        this._ondrain = callback;
        this._drain();
    }

    _drain() {
        if (!this._drained() || !this._ondrain) return;

        const ondrain = this._ondrain;
        this._ondrain = null;
        ondrain();
    }

    _drained() {
        // A write has just ended, _running is below _maxParallel
        // Stryker disable next-line ConditionalExpression,EqualityOperator: see above
        return this._flushed ? this._running === 0 : this._running < this._maxParallel;
    }
}

export function writeData<TInput>(
    callback: WriteDataCallback<TInput>,
    options: WriteDataOptions = {},
): NodeJS.WritableStream {
    return new ParallelWrite<TInput>(options.parallel || 1, {objectMode: true}, async (chunk, cb) => {
        try {
            await callback(chunk);
            cb(null);
        } catch (e) {
            cb(e as Error);
        }
    });
}
