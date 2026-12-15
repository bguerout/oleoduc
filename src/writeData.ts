import {WritableOptions, Writable} from "stream";

export type WriteDataOptions = {parallel?: number};
export type WriteDataCallback<TInput> = (data: TInput) => void | unknown;

type ParallelOnWrite<TInput> = (chunk: TInput, callback: (e?: Error | null) => void) => void;
type ParallelOnDrain = () => void;

class ParallelWrite<TInput> extends Writable {
    private _maxParallel: number;
    private _onWrite: ParallelOnWrite<TInput>;
    private _destroyed: boolean;
    private _flushed: boolean;
    private _running: number;
    private _ondrain: ParallelOnDrain | null;

    constructor(maxParallel: number, opts: WritableOptions, onWrite: ParallelOnWrite<TInput>) {
        // Only sizes the buffer of pending writes, nothing visible
        // Stryker disable next-line LogicalOperator,MethodExpression: see above
        super({...opts, highWaterMark: opts.highWaterMark || Math.max(maxParallel, 16)});
        this._maxParallel = maxParallel;
        this._onWrite = onWrite;
        this._destroyed = false;
        this._flushed = false;
        this._running = 0;
        this._ondrain = null;
    }

    _destroy(err: Error | null) {
        // Stryker disable next-line ConditionalExpression: destroy() already calls _destroy only once
        if (this._destroyed) return;
        this._destroyed = true;
        // Emitted at once: Node 13 and previous unpipe a stream on close, and a write in between would fail
        if (err) {
            this.emit("error", err);
        }
        this.emit("close");
    }

    _write(chunk: TInput, enc: BufferEncoding, callback: ParallelOnDrain) {
        this._running++;

        this._onWrite(chunk, (err) => {
            if (this._destroyed) return;
            if (err) {
                this.emit("error", err);
                this.destroy();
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
