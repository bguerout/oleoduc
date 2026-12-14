import {StringDecoder} from "string_decoder";
import {accumulateData} from "./accumulateData.ts";
import {flattenArray} from "./flattenArray.ts";
import {pipeStreams} from "./pipeStreams.ts";

export function readLineByLine() {
    // Keeps the bytes of a character split between two chunks until its end comes
    // Stryker disable next-line StringLiteral: utf8 is also the default encoding
    const decoder = new StringDecoder("utf8");

    return pipeStreams(
        accumulateData<unknown, string[], string>(
            (acc, data, flush) => {
                // The writable side is in object mode and accepts any value: only bytes need the decoder
                const text = Buffer.isBuffer(data) ? decoder.write(data) : String(data);
                const lines = text.split(/\r?\n/);
                const rest = lines.pop() || "";

                if (lines.length > 0) {
                    lines[0] = acc + lines[0];
                    flush(lines);
                    return rest;
                }

                return acc + rest;
            },
            {
                accumulator: "",
                // The last line has no line break: push it, even when the last chunk had complete lines
                finalize: (rest) => {
                    const last = rest + decoder.end();
                    return last !== "" ? [last] : undefined;
                },
                // Stryker disable BooleanLiteral: no effect, the objectMode set by accumulateData replaces both
                readableObjectMode: true,
                writableObjectMode: false,
                // Stryker restore BooleanLiteral
            },
        ),
        flattenArray(),
    );
}
