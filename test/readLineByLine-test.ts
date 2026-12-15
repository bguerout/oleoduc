import {deepStrictEqual} from "assert";
import {createStream, streamArray} from "./testUtils.ts";
import {oleoduc, readLineByLine, writeData} from "../src/index.ts";

describe("readLineByLine", () => {
    it("can read a stream line by line", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("ab");
        source.push("c\ndef\ng");
        source.push("hi\n");
        source.push(null);

        source
            .pipe(readLineByLine())
            .pipe(
                writeData((data: string) => {
                    result.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(result, ["abc", "def", "ghi"]);
                done();
            });
    });

    it("should not break a character split between two chunks", async () => {
        const result: string[] = [];
        const bytes = Buffer.from("é\nà\n");

        await oleoduc(
            streamArray([bytes.subarray(0, 1), bytes.subarray(1, 4), bytes.subarray(4)]),
            readLineByLine(),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["é", "à"]);
    });

    it("should not break a 4 bytes character split into many chunks, on the last line", async () => {
        const result: string[] = [];
        const bytes = Buffer.from("ab\n😀");

        await oleoduc(
            streamArray([bytes.subarray(0, 4), bytes.subarray(4, 5), bytes.subarray(5)]),
            readLineByLine(),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["ab", "😀"]);
    });

    it("should read chunks that are neither strings nor buffers as text", async () => {
        const result: string[] = [];

        await oleoduc(
            streamArray([12, "\n", 34]),
            readLineByLine(),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["12", "34"]);
    });

    it("should end with a replacement character when the source stops in the middle of a character", async () => {
        const result: string[] = [];

        await oleoduc(
            streamArray([Buffer.from("ab\n"), Buffer.from([0xc3])]),
            readLineByLine(),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["ab", "�"]);
    });

    it("can read a stream line by line (CRLF)", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("ab");
        source.push("c\r\ndef\r\ng");
        source.push("hi\r\n");
        source.push(null);

        source
            .pipe(readLineByLine())
            .pipe(
                writeData((data: string) => {
                    result.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(result, ["abc", "def", "ghi"]);
                done();
            });
    });

    it("can handle content without carriage return on the last line", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("ab\n");
        source.push("hi");
        source.push(null);

        source
            .pipe(readLineByLine())
            .pipe(
                writeData((data: string) => {
                    result.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(result, ["ab", "hi"]);
                done();
            });
    });

    it("can read multiple lines with backpressure", async () => {
        const array: string[] = [];
        const source = createStream();
        const manyLines = Array(250)
            .fill("line")
            .map((v, i) => `${v}-${i}\n`)
            .join("");

        source.push(manyLines);
        source.push(null);

        await oleoduc(
            source,
            readLineByLine(),
            writeData((opco: string) => {
                array.push(opco);
            }),
        );

        deepStrictEqual(array[0], "line-0");
        deepStrictEqual(array[array.length - 1], "line-249");
    });

    it("can handle content without carriage return on the last line (same chunk)", async () => {
        const result: string[] = [];
        const source = createStream();
        source.push("ab\nhi");
        source.push(null);

        await oleoduc(
            source,
            readLineByLine(),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["ab", "hi"]);
    });

    it("should not emit any line when source is empty", async () => {
        const result: string[] = [];
        const source = createStream();
        source.push(null);

        await oleoduc(
            source,
            readLineByLine(),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, []);
    });

    it("should not emit an empty line when an empty chunk is written last", async () => {
        const result: string[] = [];
        const stream = readLineByLine();
        const done = oleoduc(
            stream,
            writeData((data: string) => {
                result.push(data);
            }),
        );

        stream.write("ab\n");
        stream.write("");
        stream.end();
        await done;

        deepStrictEqual(result, ["ab"]);
    });
});
