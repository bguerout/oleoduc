import {StringDecoder} from "string_decoder";
import {accumulateData} from "./accumulateData.ts";
import {flattenArray} from "./flattenArray.ts";
import {pipeStreams} from "./pipeStreams.ts";

export function readLineByLine() {
    // Keeps the bytes of a character split between two chunks until its end comes
    const decoder = new StringDecoder("utf8");

    return pipeStreams(
        accumulateData<Buffer | string, string[], string>(
            (acc, data, flush) => {
                const lines = (typeof data === "string" ? data : decoder.write(data)).split(/\r?\n/);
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
                readableObjectMode: true,
                writableObjectMode: false,
            },
        ),
        flattenArray(),
    );
}
