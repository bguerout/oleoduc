# Migrating from 0.10.x to 0.11.0

Each change below comes with what to do to keep your code working.

## Node.js

| Change | What to do |
|---|---|
| Node.js 20 or later is required (`engines`: `>= 20`); CI no longer runs on Node 10 to 19 | Upgrade to a maintained Node.js version. If you cannot, stay on `oleoduc@0.10.x`. |
| The CommonJS build targets ES2022 instead of ES2015 | Nothing on Node 20 or later. A bundler that targets older runtimes must transpile `oleoduc` itself. |

## writeData

| Change | What to do |
|---|---|
| When destroyed with an error, the stream emits it once `destroy()` has returned, as a native stream does, instead of during the call | Nothing if you listen to `error`. Code that reads a state set by its `error` listener right after calling `destroy(err)` must wait for the event instead. |

## oleoduc

| Change | What to do |
|---|---|
| A failing chain destroys every stream, the source included (a file, a database cursor). A stream after the failing one gets the error on its own `error` listener | Do not reuse a stream after a failure. |
| Rejects with `ERR_STREAM_PREMATURE_CLOSE` when its last stream closes before its end (a client that cuts a download); it used to resolve | To keep resolving: `catch (e) { if (e.code !== "ERR_STREAM_PREMATURE_CLOSE") throw e; }` |
| Only takes `{signal}` as options; `promisify` and the stream options (`objectMode`, `highWaterMark`...) were never used on the streams you gave. The exported type `OleoducOptions` is now `{signal?: AbortSignal}`: TypeScript code that gives stream options no longer compiles | Set `objectMode` and `highWaterMark` on the streams themselves (`transformData(fn, {highWaterMark})`). |
| A stream that reports an error with `stream.emit("error", e)` instead of `stream.destroy(e)` gets the error a second time when `oleoduc` destroys it | Call `destroy(e)`, as Node.js streams do. |
| An http response given last is left to the caller when the chain fails before anything is sent, and is aborted once something is sent. It used to end with a 200, as if complete | In the `catch`, answer the error if the response has not started (`if (!res.headersSent) { res.statusCode = 500; res.end(); }`). |
| `process.stdout` or `process.stderr` given last is written to, no longer ended: `oleoduc` never resolved with it | Nothing. |
| A stream of the old API (that only emits events: `through`, slow-stream...) is destroyed when the chain fails, and the chain fails when it closes before its end | Nothing. |
| New: the `signal` option, and async generator functions as stages | |

## pipeStreams

A chain whose first stream is only readable, such as `pipeStreams(cursor, transformData(...), res)`. It returns its last stream, as before:

| Change | What to do |
|---|---|
| A failing chain destroys every stream, the source included (a file, a database cursor), and its last stream emits `error` then `close`. The last stream used to be left alone. This replaces the 0.10 entry above, where the streams after the one that fails were ended | Do not reuse a stream after a failure. Listen to `error` or `close` on the returned stream. |
| The returned stream is destroyed, and the source with it, when the consumer destroys it (a `break` out of a `for await`, a client that cuts a download): the source used to be left open | Nothing, unless you read the source again after the loop. |
| An http response given last is left to the caller when the chain fails before anything is sent: it gets the `error` on the response, where it can answer a 500. Once something is sent, the response is destroyed | In the `error` listener of the response, answer the error if `!res.headersSent`. |
| A stream of the old API (`through`, slow-stream...) in the chain is read by an adapter: it is destroyed when the chain fails, and the chain fails when it closes before its end | Nothing. |

A chain whose first stream is writable, such as `pipeStreams(new PassThrough(), transformData(...))` or `pipeStreams(transformData(...), writeData(...))`:

| Change | What to do |
|---|---|
| A failing chain destroys every one of its streams, and emits `error` once, then `close`. It no longer delivers the chunks transformed before the failure, nor emits `end` or `finish`, and a `write()` after the failure is refused. This replaces the 0.10 entries below, where the streams after the one that fails were ended and the chain closed once its output had been read | Do not reuse a stream after a failure. Listen to `error` or `close` on the returned stream. |
| The listeners of the first stream get the error too when another stream fails, whether the chain is listened to or not (they only got it when nobody listened to the chain) | Nothing, unless the same handler listens to the first stream and to the chain: it is called twice. |
| A last stream destroyed before its end, without error, fails the chain with `ERR_STREAM_PREMATURE_CLOSE`. It used to make the chain finish and close | Handle the `error`, or keep the old behaviour by ignoring this code: `chain.on("error", (e) => { if (e.code !== "ERR_STREAM_PREMATURE_CLOSE") throw e; })`. |
| Destroying the chain destroys its streams (when the consumer leaves, or when a `oleoduc` or a `signal` that holds the chain fails): they were left open | Nothing, unless you read one of its streams after destroying the chain. |
| A chain whose last stream is `process.stdout`, `process.stderr` or a writable of the old API is a new writable stream that finishes with the last stream, not the first stream: `process.stdout` is written to, never ended | Nothing. |

## concatStreams, mergeStreams and transformStream

| Change | What to do |
|---|---|
| Destroying the stream destroys the streams it holds: those it merges, the current one and those not consumed yet for `concatStreams`, the one returned by the callback for `transformStream`. A stream a function resolves with once the stream is destroyed is destroyed too. An error of a stream they hold destroys them with it (they emitted it and went on): they emit it once, then close. They were left open | Nothing, unless you read one of these streams after destroying the one that holds it. |

## Iterating with `for await`

| Change | What to do |
|---|---|
| Leaving the loop before the end (`break`, `return`, an error) destroys the whole chain of a `pipeStreams`, its source included (a database cursor, a file), not only the stream iterated. This replaces the 0.10 entry below, where the streams before it were left paused | Nothing. To read the chain again after leaving the loop, keep using an iterable without `return` (see below). |
| The iterator is the one of Node.js streams (a stream of `transformData` or `filterData` given last still gets the iterator of `Readable`). A stream created with `autoDestroy: false` is destroyed once the loop has reached its end, as the native iterator does; it was left open | Nothing, unless you read or write a stream created with `autoDestroy: false` after iterating over it. |

# Migrating from 0.9.x to 0.10.0

Each change below comes with what to do to keep your code working.

Upgrading from 0.9.x straight to 0.11.0? Apply the entries below, then the ones of 0.11.0 above: the entries marked "Replaced in 0.11.0" describe a behaviour that 0.11.0 changes again.

## accumulateData

| Change | What to do |
|---|---|
| `flush` returns a promise, resolved when the next step is ready for more data | Nothing is required. Await it (`await flush(data)`) to honor backpressure when you flush many times for a single chunk. With TypeScript and the `@typescript-eslint/no-floating-promises` rule, calls to `flush` that are not awaited are now reported: await them or prefix them with `void`. |
| The callback can be typed as async (`Promise<TAcc>`) | Nothing: it was already supported at runtime. |
| New `finalize(acc)` option, called at the end of the stream, returns what remains to be pushed or `undefined` | Nothing is required: without `finalize`, the end of the stream behaves as before (the accumulator is pushed only if the last chunk did not call `flush`). If you group consecutive values by key, or carry a remainder from one chunk to the next, your last group or remainder was lost: add `finalize` to push it. |
| `transform`, `flush`, `read`, `write`, `final`, `destroy`… given in the options are ignored | Do not pass stream methods in the options: they used to replace the internals of the stream. |

## concatStreams and mergeStreams

| Change | What to do |
|---|---|
| A `next` function of `concatStreams`, or a stream function given to `mergeStreams`, that throws or rejects now fails the stream: it emits `error` and `oleoduc` rejects. It was an unhandled rejection, which stops the process on Node 15 and later, and the stream never ended | Nothing: listen for `error`, or catch the rejection of `oleoduc`, as for the error of a stream. |
| `mergeStreams()` without any stream returns a stream that ends at once. It threw a `TypeError` | Nothing. |

## groupData

| Change | What to do |
|---|---|
| No empty group `[]` is pushed on an empty source | Remove the code that ignored this empty group, or keep the previous behaviour with the snippet below. |

To keep the 0.9.x behaviour of `groupData` (an empty group `[]` on an empty source), use `accumulateData` without `finalize`:

```js
const { accumulateData } = require("oleoduc");

function groupDataLegacy({ size = 1 } = {}) {
  return accumulateData((acc, data, flush) => {
    const group = [...acc, data];
    if (group.length === size) {
      flush(group);
      return [];
    }
    return group;
  }, { accumulator: [] });
}
```

## oleoduc and pipeStreams

| Change | What to do |
|---|---|
| On Node 14 and later, when a stream destroyed on error fails, such as a `Transform` or `accumulateData`, the streams after it are ended with the chunks they had already received, as with `transformData` and `filterData`: a `writeData` at the end of the chain finishes, and a chain returned by `pipeStreams` ends once its output has been read. They were left open *(Replaced in 0.11.0: see the top of this file.)* | Nothing, unless you ended the streams after the failing one yourself: remove that code. Listen for `error` to know that the chain has failed. |

## pipeStreams

A chain whose first stream is writable and last stream readable, such as `pipeStreams(new PassThrough(), transformData(...))`:

| Change | What to do |
|---|---|
| `finish` is emitted once, when the last stream has finished. It was emitted a first time as soon as the first stream had finished. `oleoduc` given such a chain last now resolves once every chunk has gone through it, instead of before. As for a `Transform`, the chain can only finish if its output is read: past its buffers, a chain nobody reads never finishes, and `oleoduc` does not read its last stream | Read the output of the chain (`pipe`, `resume()` or `for await`) before waiting for its `finish`. With `oleoduc`, end the chain with a writable stream such as `writeData`, or call `resume()` on it. If you listened to the `finish` of the chain to know that its first stream had finished, listen to the `finish` of the first stream instead. |
| On Node 14 and later, `close` is emitted once, after the chain has ended and finished, instead of twice. It is no longer emitted while the output of the chain has not been read to the end | Remove the code that ignored the second `close`. Read the output of the chain to the end before waiting for its `close`. |
| When one of its streams fails, the chain no longer emits `finish`: it emits `error` once, then `close` once its output has been read to the end. On Node 13 and previous, only when the failing stream still ends the next one, as `transformData` and `filterData` do: a `Transform` that fails leaves the chain open there. The chain emitted the `finish` and `close` of its last stream *(Replaced in 0.11.0: see the top of this file.)* | Listen for `error` to know that a chain has failed, not for `finish` or `close`. |

A chain whose first stream is writable and last stream only writable, such as `pipeStreams(transformData(...), writeData(...))`:

| Change | What to do |
|---|---|
| A new writable stream is returned instead of the first stream. It emits `finish` once the last stream has finished, instead of as soon as the first one had: `oleoduc` and `stream.pipeline` given such a chain last resolved before the writes were done, and now wait for them. A chain nested in another one no longer stalls. When one of its streams fails, it emits `error` once, then `close` once the last stream has finished or closed, and never `finish` *(it closes at once in 0.11.0)*. When nobody listens for `error` on it, the listeners of the first stream get the errors of the other streams, as in 0.9.x, when the chain was its first stream: code that ignores the returned stream and listens to its first stream keeps working. The returned stream is not readable, and its TypeScript type is `NodeJS.WritableStream` | Nothing, unless you used the returned stream as the first one: keep a reference to the first stream to compare it, pipe it or read it. |

## readLineByLine

| Change | What to do |
|---|---|
| The last line without a line break is pushed even when it comes in the same chunk as a line break (`"ab\nhi"` gave `["ab"]`, now `["ab", "hi"]`) | Remove any workaround that read the last line separately. |
| No empty line `""` is pushed on an empty source | Remove the code that ignored this empty line. |
| A character split between two chunks (a multi-byte UTF-8 character, such as `é` or an emoji) is no longer replaced by `�` | Nothing: remove any workaround that read the source with `setEncoding("utf8")` to avoid it. |
| No empty line `""` is pushed when an empty chunk is written last directly into the stream (`write("ab\n"); write("")` gave `["ab", ""]`, now `["ab"]`; unchanged through a pipe, which drops empty chunks) | Remove the code that ignored this empty line. |

## transformIntoJSON

| Change | What to do |
|---|---|
| An empty `arrayWrapper` (`{}`) gives valid JSON (`{"items":[...]}`). It gave `{,"items":[...]}` | Nothing. |
| The `arrayWrapper` given in the options is no longer modified at the end of an empty stream. Reused for another stream, it gave a duplicated property (`{"total":1,"items":[],"items":[...]}`). On an empty stream, the wrapper is serialized as on a non-empty one: its `toJSON` method is honored, and the array property is no longer missing from what it returns | Nothing, unless you read the `items` property added to your wrapper: read the JSON produced instead. |

## transformIntoCSV

| Change | What to do |
|---|---|
| A cell holding the separator, a double quote or a line break is enclosed in double quotes, and its double quotes are doubled (RFC 4180). The column names follow the same rule. Such a cell was written as it was, which shifted the columns of its line or split it | Nothing, unless your `mapper` adds or escapes double quotes itself (``mapper: (v) => `"${v}"` ``): remove it, or the cells are escaped twice (`"""John"""`). To keep the 0.9.x output, pass `escape: false`. |
| The value returned by the `mapper` is escaped | Return the value of the cell from the `mapper`, without quoting it. |
| A `separator` holding a double quote or a line break throws an error, unless `escape` is `false`: its cells could not be read back | Use another separator, or pass `escape: false`. |

## writeData

| Change | What to do |
|---|---|
| `destroy(error)` emits the error, then `close`. It emitted only `close`: `oleoduc` resolved as if every write had been done. On Node 14 and later, a write after `end()` now emits `error` too, as a native `Writable` does (Node 13 and previous already did) | Nothing, unless you destroyed it with an error on purpose to stop without failing: call `destroy()` without error. Listen for `error` if you may write after `end()`. |
| With `parallel`, a new write starts as soon as any running write ends, instead of waiting for the oldest one: writes still never exceed `parallel` at the same time | Nothing, unless your callback relied on a write starting only after every older write had ended: then use `parallel: 1`. |

## Iterating with `for await` (pipeStreams, mergeStreams)

| Change | What to do |
|---|---|
| On a binary stream (`objectMode: false`), each iteration yields the data buffered so far instead of a single byte (a 1 KB chunk gave 1024 one-byte Buffers, now a single Buffer) | If your loop expected one byte per iteration, iterate over the bytes of each chunk (`for (const byte of chunk)`). Object streams still yield one object per iteration. |
| Iterating over a stream that has already ended stops at once. The loop waited forever for an `end` event already emitted | Nothing. |
| Leaving the loop before the end of the stream (`break`, `return`, an error thrown in the loop or by the stream) destroys the stream iterated, as the native iterator of a Node.js stream does. It was left open. Only the stream iterated is destroyed: the streams before it in a `pipeStreams` chain, or merged by `mergeStreams`, are unpiped and left paused, as before. A `transformData` or a `filterData` iterated only emits `close` when destroyed, as before: it is not stopped. *(Replaced in 0.11.0: see the top of this file.)* | To release a source such as a database cursor, destroy it after the loop, or iterate over it directly. To read the stream again after leaving the loop, iterate through an iterable whose iterator has no `return` method, which a `break` does not close: `const iterator = stream[Symbol.asyncIterator](); const keepOpen = {[Symbol.asyncIterator]: () => ({next: () => iterator.next()})};`, then `for await (const chunk of keepOpen)` as many times as needed. |
