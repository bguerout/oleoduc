# oleoduc

oleoduc (french synonym of pipeline) provides tools to easily stream data.

```sh
npm install oleoduc
```

It requires Node.js 20 or later, and can be used with both CommonJS and ESM

```js
const { ... } = require("oleoduc");
// or
import { ... } from "oleoduc";
```

[![NPM](https://img.shields.io/npm/v/oleoduc.svg)](https://www.npmjs.com/package/oleoduc)
![ci](https://github.com/bguerout/oleoduc/actions/workflows/ci.yml/badge.svg)
[![codecov](https://codecov.io/gh/bguerout/oleoduc/branch/master/graph/badge.svg?token=BVLPFRCPRH)](https://codecov.io/gh/bguerout/oleoduc)

## Getting started

### Features

- Easily transform, filter and write data flowing through the stream
- Catch stream errors
- Pipe and merge streams together
- Read a stream as if it were a promise

### Quick tour

Read a file, parse each line and store it into a database

```js
const { oleoduc, readLineByLine, transformData, writeData } = require("oleoduc");
const { createReadStream } = require("fs");

// Read each line from a file, parse it as json and store each document into MongoDB.
// No need to load all content into the memory
await oleoduc(
  createReadStream("/path/to/file"),
  readLineByLine(),
  transformData((line) => JSON.parse(line)),
  writeData((json) => db.insertOne(json)),
)
```

Stream JSON to client through an express server

```js
const express = require("express");
const { pipeStreams, transformIntoJSON } = require("oleoduc");

// Consume for example a MongoDB cursor and send documents as it flows
const app = express();
app.get("/documents", async (req, res) => {
  pipeStreams(
    db.collection("documents").find().stream(),
    transformIntoJSON(),// Stream the documents as a json array
    res
  );
});
```

Create a stream to parse CSV and iterate over it

```js
const { pipeStreams } = require("oleoduc");
const { createReadStream } = require("fs");
const { parse } = require("csv-parse");

const csvStream = pipeStreams(
  createReadStream("/path/to/file.csv"),
  parse(),
)

for await (const data of csvStream) {
  await db.insertOne(data)
}
```

# API

Upgrading from 0.9.x? See [MIGRATION.md](MIGRATION.md).

* [accumulateData](#accumulatedatacallback-options)
* [concatStreams](#concatstreamsstreams-options)
* [filterData](#filterdatacallback-options)
* [flattenArray](#flattenarrayoptions)
* [groupData](#groupdataoptions)
* [mergeStreams](#mergestreamsstreams-options)
* [oleoduc](#oleoducstreams-options)
* [pipeStreams](#pipestreamsstreams-options)
* [readLineByLine](#readlinebyline)
* [transformData](#transformdatacallback-options)
* [transformIntoCSV](#transformintocsvoptions)
* [transformIntoJSON](#transformintojsonoptions)
* [transformStream](#transformstreamcallback-options)
* [writeData](#writedatacallback-options)
* [writeToStdout](#writetostdout)

## accumulateData(callback, [options])

Allows data to be accumulated before piping them to the next step. It can be used to reduce or group data

#### Parameters

- `callback`: a function with signature `function(acc, data, flush)` that must return the accumulated data (can be a
  promise). Call `flush` to push the data accumulated yet. `flush` returns a promise resolved when the next step is ready
  for more data: await it to honor backpressure when flushing many times for a single chunk;
- `options`:
    - `accumulator`: Initial value of the accumulator (default: `null`)
    - `finalize`: A function with signature `function(acc)` called at the end of the stream, that returns what remains to
      be pushed, or `undefined` to push nothing (can be a promise). Without `finalize`, the accumulator is pushed at the end
      of the stream only if the last chunk did not call `flush` (on an empty source, the initial accumulator is pushed,
      like `Array.prototype.reduce`). A `null` accumulator is never pushed: `null` ends a stream
    - `*`: The rest of the options is passed
      to [stream.Transform](https://nodejs.org/api/stream.html#stream_class_stream_transform)

#### Examples

Reduce values from the source into a single string

```js
const { oleoduc, accumulateData, writeData } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from(["j", "o", "h", "n"]);

await oleoduc(
  source,
  accumulateData((acc, value) => {
    return acc + value;
  }, { accumulator: "" }),
  writeData((acc) => console.log(acc))
);

// --> Output:
"john"
```

Group values into an array

```js
const { oleoduc, accumulateData, writeData } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from(["John", "Doe", "Robert", "Hue"]);

await oleoduc(
  source,
  accumulateData((acc, data, flush) => {
    //Group firstname and lastname
    acc = [...acc, data];
    if (acc.length < 2) {
      //Accumulate data until we have firstname and lastname
      return acc;
    } else {
      //flush the group
      flush(acc.join(" "));
      //Reset accumulator for the next group
      return [];
    }

  }, { accumulator: [] }),
  writeData((fullname) => console.log(fullname))
);

// --> Output:
"John Doe"
"Robert Hue"
```

Group consecutive values by key (`finalize` pushes the last group)

```js
const { oleoduc, accumulateData, writeData } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from(["a1", "a2", "b1"]);

await oleoduc(
  source,
  accumulateData((group, data, flush) => {
    if (group.length > 0 && group[0][0] !== data[0]) {
      flush(group); // The key has changed: push the previous group
      return [data];
    }
    return [...group, data];
  }, {
    accumulator: [],
    finalize: (group) => (group.length > 0 ? group : undefined),
  }),
  writeData((group) => console.log(group))
);

// --> Output:
["a1", "a2"]
["b1"]
```

## concatStreams(...streams, [options])

Allows multiple streams to be processed one after the other.

Destroying the returned stream destroys the current stream and those not consumed yet.

#### Parameters

- `streams`: A list of streams or a function returning the next stream to process or `null` when no more streams
  available
- `options`: Options are passed to [stream.PassThrough](https://nodejs.org/api/stream.html#class-streampassthrough)

#### Examples

Read files as if it were a single one

```js
const { oleoduc, concatStreams, writeData } = require("oleoduc");
const { createReadStream } = require("fs");

await oleoduc(
  concatStreams(
    createReadStream("/path/to/file1.txt"),
    createReadStream("/path/to/file2.txt")
  ),
  writeData((chunk) => console.log(chunk.toString()))
);
```

Read files until no more available

```js
const { oleoduc, concatStreams, writeData } = require("oleoduc");
const { createReadStream } = require("fs");

async function next() {
  const fileName = await getFilenameFromAnAsyncFunction()
  return fileName ? createReadStream(fileName) : null;
}

await oleoduc(
  concatStreams(next),
  writeData((chunk) => console.log(chunk.toString()))
);
```

## filterData(callback, [options])

Allows data to be filtered (return a falsy value to ignore the current chunk).

Note that by default a chunk is processed when the previous one has been pushed to the next step (sequentially).

This behaviour can be changed to filter multiple chunks in parallel (based
on [parallel-transform](https://www.npmjs.com/package/parallel-transform)). This is useful when filtering chunk is
slow.

#### Parameters

- `callback`: a function with signature `function(data)` that must return a falsy value (`false`, `null`, `undefined`…)
  to ignore a chunk.
  Note that the returned value can be a promise.
- `options`:
    - `parallel`: Number of chunks processed at the same time (default: 1)
    - `*`: The rest of the options is passed
      to [parallel-transform](https://github.com/mafintosh/parallel-transform#stream-options)

#### Examples

Keeping only some numbers

```js
const { oleoduc, filterData, writeData } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from([1, 2]);

await oleoduc(
  source,
  filterData((data) => data === 1),
  writeData((obj) => console.log(obj))
);

// --> Output:
1
```

## flattenArray([options])

Allows chunks of an array to be streamed as if each was part of the source

#### Parameters

- `options`:
    - `*`: The rest of the options is passed
      to [stream.Transform](https://nodejs.org/api/stream.html#stream_class_stream_transform)

#### Examples

Flatten chunks

```js
const { oleoduc, flattenArray, writeData } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from([["John Doe"], ["Robert Hue"]]);

await oleoduc(
  source,
  flattenArray(),
  writeData((fullname) => console.log(fullname))
);

// --> Output:
"John Doe"
"Robert Hue"
```

## groupData([options])

A pre-built accumulator to group data into arrays (without the need to flush). The last group holds the remaining
elements, fewer than `size` when the count is not a multiple of it

#### Parameters

- `options`:
    - `size`: The number of elements in each group (default: 1)
    - `*`: The rest of the options is passed
      to [stream.Transform](https://nodejs.org/api/stream.html#stream_class_stream_transform)

#### Examples

```js
const { oleoduc, groupData, writeData } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from(["John", "Doe", "Robert", "Hue"]);

await oleoduc(
  source,
  groupData({ size: 2 }),
  writeData((group) => console.log(group))
);

// --> Output:
["John", "Doe"]
["Robert", "Hue"]
```

## mergeStreams(...streams, [options])

Allows chunks of multiple streams to be processed in no particular order.

Destroying the returned stream destroys the streams it merges.

#### Parameters

- `streams`: A list of streams
- `options`: Options are passed to [stream.PassThrough](https://nodejs.org/api/stream.html#class-streampassthrough)

#### Examples

Read files as if it were a single one

```js
const { oleoduc, mergeStreams, writeData } = require("oleoduc");
const { createReadStream } = require("fs");

await oleoduc(
  mergeStreams(
    createReadStream("/path/to/file1.txt"),
    createReadStream("/path/to/file2.txt")
  ),
  writeData((chunk) => console.log(chunk.toString()))
);
```

## oleoduc(...streams, [options])

Pipe streams together and returns a promise, resolved once the last stream has finished.

It is built on nodejs
[stream.promises.pipeline](https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options):
when a stream fails, the promise rejects with its error and every stream of the chain is destroyed, the source included
(a file, a database cursor). Do not reuse a stream after a failure.

The promise also rejects with `ERR_STREAM_PREMATURE_CLOSE` when the last stream closes before its end (a client that
cuts a download).

#### Parameters

- `streams`: A list of streams to pipe together. A stage can also be an async generator function, which receives the
  data of the previous stage and yields the data of the next one.
- `options`:
    - `signal`: An `AbortSignal`: once aborted, every stream is destroyed and the promise rejects with an `AbortError`

Stream options (`objectMode`, `highWaterMark`...) are set on each stream, not on `oleoduc`.

When the last stream is `process.stdout` or `process.stderr`, it is written to but not ended.

When the last stream is an http response, a chain that fails before anything is sent leaves it untouched, so that
you can answer an error (a 500). Once something is sent, the response is destroyed, which tells the client that its body
is incomplete.

#### Examples

Create an oleoduc and wait for stream to be consumed

```js
const { oleoduc, writeData } = require("oleoduc");

await oleoduc(
  source,
  writeData((obj) => console.log(obj))
);
```

Handle errors

```js
const { oleoduc, writeData } = require("oleoduc");

try {
  await oleoduc(
    source,
    writeData((obj) => {
      throw new Error();
    })
  );
} catch (e) {
  //Handle error
}
```

Stop a chain

```js
const { oleoduc, writeData } = require("oleoduc");

const controller = new AbortController();
setTimeout(() => controller.abort(), 1000);

await oleoduc(
  source,
  writeData((obj) => console.log(obj)),
  { signal: controller.signal }
); // rejects with an AbortError once aborted
```

Use an async generator as a stage

```js
const { oleoduc, writeData } = require("oleoduc");

await oleoduc(
  source,
  async function* (data) {
    for await (const obj of data) {
      yield obj.name;
    }
  },
  writeData((name) => console.log(name))
);
```

## pipeStreams(...streams, [options])

Pipes streams together, as `stream.pipeline` does, and returns a single stream that stands for the chain.

- When a stream fails, every stream of the chain is destroyed, the source included (a database cursor, a file), and the
  returned stream emits `error` once, then `close`. Do not reuse a stream after a failure.
- When the first stream is only readable, the returned stream is the last one. When it is writable, it is a new stream:
  it writes to the first stream, and reads the last one if it is readable (the stream emits `finish` once every chunk
  has gone through the last stream, and as for a `Transform` its output must be read for it to finish), or finishes with
  the last one when it is only writable (such as `writeData`), so that `oleoduc` or `stream.pipeline` wait for every write.
- When the stream is destroyed, by its consumer or by an `oleoduc` that fails, every stream of the chain is destroyed.
  A last stream destroyed before its end fails the chain with `ERR_STREAM_PREMATURE_CLOSE`.
- When nobody listens for `error` on the returned stream, the listeners of the first stream get the error; if there is
  none either, it is thrown.
- When an http response is given last and the chain fails before anything is sent, the response is not destroyed:
  listen to `error` and answer it (a 500). Once something is sent, it is destroyed, which tells the client that its body
  is incomplete.
- If the last stream is readable, the returned stream is iterable. Leaving the loop before the end (`break`) destroys
  the chain, the source included.
- `process.stdout` and `process.stderr` can be given last: they are written to and never ended. A stream of the old API
  (`through`, `slow-stream`...) can be part of the chain.

#### Parameters

- `streams`: A list of streams to pipe together
- `options`:
    - `*`: The rest of the options is passed
      to [stream.Transform](https://nodejs.org/api/stream.html#stream_class_stream_transform), or
      to [stream.Writable](https://nodejs.org/api/stream.html#class-streamwritable) when the last stream is only writable.
      They only apply to the stream created for the chain, when its first stream is writable: with a first stream only
      readable, the last stream is returned as it is

#### Examples

Pipe streams

```js
const { oleoduc, pipeStreams, transformData, writeData } = require("oleoduc");

async function getCursor() {
  const cursor = await getDataFromDB();
  return pipeStreams(
    cursor,
    transformData((data) => data.value * 10),
  )
}

const cursor = await getCursor();
await oleoduc(
  cursor,
  writeData((data) => console.log(data))
);
```

Iterate over a chained readable stream

```js
const { pipeStreams, transformData } = require("oleoduc");

const stream = pipeStreams(
  source,
  transformData((data) => data.trim()),
);

for await (const data of stream) {
  console.log(data)
}

```

Handle errors in single event listener

```js
const { pipeStreams, writeData } = require("oleoduc");

const stream = pipeStreams(
  source,
  writeData((obj) => {
    throw new Error();
  })
);

stream.on("error", (e) => {
  //Handle error
});
```

## readLineByLine()

Allows data to be read line by line

#### Examples

Read a [ndjson](http://ndjson.org/) file line by line

```js
const { oleoduc, readLineByLine, transformData, writeData } = require("oleoduc");
const { createReadStream } = require("fs");

await oleoduc(
  createReadStream("/path/to/file.ndjson"),
  readLineByLine(),
  transformData(line => JSON.parse(line)),
  writeData((json) => console.log(json))
);
```

## transformData(callback, [options])

Allows data to be manipulated and transformed during a stream processing.

Note that by default a chunk is processed when the previous one has been pushed to the next step (sequentially).

This behaviour can be changed to transform multiple chunks in parallel (based
on [parallel-transform](https://www.npmjs.com/package/parallel-transform)). This is useful when transforming chunk is
slow (e.g. async call to a database).

#### Parameters

- `callback`: a function with signature `function(data)` that must return the transformed data, or `null` or `undefined` to
  ignore it.
  Note that the returned value can be a promise.
- `options`:
    - `parallel`: Number of chunks processed at the same time (default: 1)
    - `*`: The rest of the options is passed
      to [parallel-transform](https://github.com/mafintosh/parallel-transform#stream-options)

#### Examples

Transforming a number into an object

```js
const { oleoduc, transformData, writeData } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from([1, 2]);

await oleoduc(
  source,
  transformData((data) => {
    return ({ value: data });
  }),
  writeData((obj) => console.log(obj))
);

// --> Output:
{
  value: 1
}
{
  value: 2
}
```

## transformIntoCSV([options])

Allows data to be streamed as if it were a csv

A cell holding the separator, a double quote or a line break is enclosed in double quotes, and its double quotes are
doubled ([RFC 4180](https://www.rfc-editor.org/rfc/rfc4180)). With a separator of several characters, a cell holding any
of them is enclosed. The column names follow the same rule. Lines end with `\n`.

#### Parameters

- `options`:
    - `separator`: The separator between columns (default: `;`). It cannot hold a double quote or a line break unless
      `escape` is `false`
    - `columns`: An object to map each column (default: the keys of the object)
    - `mapper`: A function with signature `function(value)` that must return the value of the current cell. The
      value it returns is escaped: it must not add double quotes itself
    - `escape`: Set it to `false` to write the cells as they are, without escaping them (default: `true`)
    - `bom`: Set it to `true` to start the output with a byte order mark, for spreadsheets that need one to read
      UTF-8 (default: `false`)

#### Examples

Stream data as if it were a csv

```js
const { oleoduc, transformIntoCSV } = require("oleoduc");
const { Readable } = require("stream");
const { createWriteStream } = require("fs");

const source = Readable.from([{ firstName: "John", lastName: "Doe" }, { firstName: "Robert", lastName: "Hue; Jr" }]);

await oleoduc(
  source,
  transformIntoCSV(),
  createWriteStream("/path/to/file")
);

// --> Output CSV file
`
firstName;lastName
John;Doe
Robert;"Hue; Jr"
`
```

Stream data as if it were a csv with options

```js
const { oleoduc, transformIntoCSV } = require("oleoduc");
const { Readable } = require("stream");
const { createWriteStream } = require("fs");

const source = Readable.from([{ firstName: "John", lastName: "Doe" }, { firstName: "Robert", lastName: "Hue" }]);

await oleoduc(
  source,
  transformIntoCSV({
    separator: "|",
    mapper: (v) => String(v).toUpperCase(),
    columns: {
      fullname: (data) => `${data.firstName} ${data.lastName}`,
      date: () => new Date().toISOString(),
    },
  }),
  createWriteStream("/path/to/file")
);

// --> Output CSV file
`
FULLNAME|DATE
JOHN DOE|2021-03-12T21:34:13.085Z
ROBERT HUE|2021-03-12T21:34:13.085Z
`
```

## transformIntoJSON([options])

Allows data to be streamed as if it were a json string

#### Parameters

- `options`:
    - `arrayWrapper`: An object whose properties are written before the array, which becomes one of its properties
    - `arrayPropertyName`: The json property name of the array (default: `items`)

Without any of these options, the output is a bare json array.

#### Examples

Stream data as if it were a json array

```js
const { oleoduc, transformIntoJSON } = require("oleoduc");
const { Readable } = require("stream");
const { createWriteStream } = require("fs");

const source = Readable.from([{ user: "John Doe" }, { user: "Robert Hue" }]);

await oleoduc(
  source,
  transformIntoJSON(),
  createWriteStream("/path/to/file.json")
);

// --> Output JSON file
[{"user":"John Doe"},{"user":"Robert Hue"}]
```

Stream data as if it were a json object with an array property inside

```js
const { oleoduc, transformIntoJSON } = require("oleoduc");
const { Readable } = require("stream");
const { createWriteStream } = require("fs");

const source = Readable.from([{ user: "John Doe" }, { user: "Robert Hue" }]);

await oleoduc(
  source,
  transformIntoJSON({ arrayWrapper: { other: "data" }, arrayPropertyName: "users" }),
  createWriteStream("/path/to/file.json")
);

// --> Output JSON file
{"other":"data","users":[{"user":"John Doe"},{"user":"Robert Hue"}]}
```

## transformStream(callback, [options])

Allows chunks of a sub-stream to be streamed as if each was part of the source

Destroying the returned stream destroys the sub-stream.

#### Parameters

- `callback`: a function with signature `function(data)` that must return a readable stream (can be a promise). The
  chunks of this stream are pushed in place of `data`
- `options`:
    - `*`: The rest of the options is passed
      to [stream.Transform](https://nodejs.org/api/stream.html#stream_class_stream_transform)

#### Examples

```js
const { oleoduc, transformStream, writeData } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from(["House 1", "House 2"]);

await oleoduc(
  source,
  transformStream((house) => {
    const people = getListOfPeopleLivingInTheHouse(house);
    return Readable.from(people); //Return a stream
  }),
  writeData((name) => console.log(name))
);

// --> Output:
"John Doe"
"John Doe Jr"
"Robert Hue"
"Robert Hue Jr"
```

## writeData(callback, [options])

Allows data to be written somewhere. Note that it must be the last step.

Note that by default a chunk is processed when the previous one has been written (sequentially).

This behaviour can be changed to write multiple chunks in parallel. This is useful when writing chunk is slow (e.g.
async call to a database).

#### Parameters

- `callback`: a function with signature `function(data)` to write the data. Note that the returned value can be a
  promise.
- `options`:
    - `parallel`: Number of chunks processed at the same time (default: 1)

#### Examples

Writing data to stdout

```js
const { oleoduc, writeData } = require("oleoduc");

await oleoduc(
  source,
  writeData((data) => console.log("New chunk", data))
);
```

Writing data into a database, 10 documents at a time

```js
const { oleoduc, writeData } = require("oleoduc");

await oleoduc(
  source,
  writeData((data) => db.insertOne(data), { parallel: 10 })
);
```

## writeToStdout()

Allows data to be written to the standard output. The stream it returns finishes once every chunk has been written.

`process.stdout` can also be given last to `oleoduc` or `pipeStreams`: it is written to and never ended.

Its chunks must be strings or buffers.

#### Examples

Write data as csv to the standard output

```js
const { oleoduc, transformIntoCSV, writeToStdout } = require("oleoduc");
const { Readable } = require("stream");

const source = Readable.from([{ firstName: "John", lastName: "Doe" }]);

await oleoduc(
  source,
  transformIntoCSV(),
  writeToStdout()
);

// --> Output:
firstName;lastName
John;Doe
```
