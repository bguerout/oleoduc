# Migrating from 0.9.x to 0.10.0

Each change below comes with what to do to keep your code working.

## accumulateData

| Change | What to do |
|---|---|
| `flush` returns a promise, resolved when the next step is ready for more data | Nothing is required. Await it (`await flush(data)`) to honor backpressure when you flush many times for a single chunk. With TypeScript and the `@typescript-eslint/no-floating-promises` rule, calls to `flush` that are not awaited are now reported: await them or prefix them with `void`. |
| The callback can be typed as async (`Promise<TAcc>`) | Nothing: it was already supported at runtime. |
| New `finalize(acc)` option, called at the end of the stream, returns what remains to be pushed or `undefined` | Nothing is required: without `finalize`, the end of the stream behaves as before (the accumulator is pushed only if the last chunk did not call `flush`). If you group consecutive values by key, or carry a remainder from one chunk to the next, your last group or remainder was lost: add `finalize` to push it. |
| `transform`, `flush`, `read`, `write`, `final`, `destroy`… given in the options are ignored | Do not pass stream methods in the options: they used to replace the internals of the stream. |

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

## readLineByLine

| Change | What to do |
|---|---|
| The last line without a line break is pushed even when it comes in the same chunk as a line break (`"ab\nhi"` gave `["ab"]`, now `["ab", "hi"]`) | Remove any workaround that read the last line separately. |
| No empty line `""` is pushed on an empty source | Remove the code that ignored this empty line. |
| A character split between two chunks (a multi-byte UTF-8 character, such as `é` or an emoji) is no longer replaced by `�` | Nothing: remove any workaround that read the source with `setEncoding("utf8")` to avoid it. |
| No empty line `""` is pushed when an empty chunk is written last directly into the stream (`write("ab\n"); write("")` gave `["ab", ""]`, now `["ab"]`; unchanged through a pipe, which drops empty chunks) | Remove the code that ignored this empty line. |

## writeData

| Change | What to do |
|---|---|
| With `parallel`, a new write starts as soon as any running write ends, instead of waiting for the oldest one: writes still never exceed `parallel` at the same time | Nothing, unless your callback relied on a write starting only after every older write had ended: then use `parallel: 1`. |

## Iterating with `for await` (pipeStreams, mergeStreams)

| Change | What to do |
|---|---|
| On a binary stream (`objectMode: false`), each iteration yields the data buffered so far instead of a single byte (a 1 KB chunk gave 1024 one-byte Buffers, now a single Buffer) | If your loop expected one byte per iteration, iterate over the bytes of each chunk (`for (const byte of chunk)`). Object streams still yield one object per iteration. |
