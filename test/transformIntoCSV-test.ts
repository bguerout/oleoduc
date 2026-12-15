import {deepStrictEqual, fail, strictEqual, ok} from "assert";
import {createStream, delay, streamArray} from "./testUtils.ts";
import {oleoduc, transformIntoCSV, TransformIntoCSVOptions, writeData} from "../src/index.ts";

type FullNameParams = {firstName: string; lastName: string};

describe("transformIntoCSV", () => {
    it("should transform object into a csv", (done) => {
        const source = createStream();
        source.push({firstName: "Robert", lastName: "Hue"});
        source.push(null);

        const csv: string[] = [];
        source
            .pipe(transformIntoCSV())
            .pipe(
                writeData((line: string) => {
                    csv.push(line);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(csv, ["firstName;lastName\n", "Robert;Hue\n"]);
                done();
            });
    });

    it("should transform object with mapper (without escaping)", (done) => {
        const source = createStream();
        source.push({firstName: "Robert", lastName: "Hue"});
        source.push(null);

        const csv: string[] = [];
        source
            .pipe(transformIntoCSV({mapper: (v) => `"${v}"`, escape: false}))
            .pipe(
                writeData((line: string) => {
                    csv.push(line);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(csv, ['"firstName";"lastName"\n', '"Robert";"Hue"\n']);
                done();
            });
    });

    it("should transform object into a csv with bom", (done) => {
        const source = createStream();
        source.push({firstName: "Robert", lastName: "Hue"});
        source.push(null);

        const csv: string[] = [];
        source
            .pipe(transformIntoCSV({bom: true}))
            .pipe(
                writeData((line: string) => {
                    csv.push(line);
                }),
            )
            .on("finish", () => {
                ok(csv[0].startsWith("\ufeff"));
                done();
            });
    });

    it("should transform object into a csv with separator", (done) => {
        const source = createStream();
        source.push({firstName: "Robert", lastName: "Hue"});
        source.push({firstName: "John", lastName: "Doe"});
        source.push(null);

        const csv: string[] = [];
        source
            .pipe(
                transformIntoCSV({
                    separator: "|",
                }),
            )
            .pipe(
                writeData((line: string) => {
                    csv.push(line);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(csv, ["firstName|lastName\n", "Robert|Hue\n", "John|Doe\n"]);
                done();
            });
    });

    it("should transform object into a csv with custom columns", (done) => {
        const source = createStream();
        source.push({firstName: "Robert", lastName: "Hue"});
        source.push(null);

        const csv: string[] = [];
        source
            .pipe(
                transformIntoCSV({
                    columns: {
                        fullName: (data) => `${data.firstName} ${data.lastName}`,
                    },
                }),
            )
            .pipe(
                writeData((line: string) => {
                    csv.push(line);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(csv, ["fullName\n", "Robert Hue\n"]);
                done();
            });
    });

    it("should transform object into a csv with async columns", (done) => {
        const source = createStream();
        source.push({firstName: "Robert", lastName: "Hue"});
        source.push(null);

        const csv: string[] = [];
        source
            .pipe(
                transformIntoCSV({
                    columns: {
                        fullName: (data: FullNameParams) => Promise.resolve(`${data.firstName} ${data.lastName}`),
                        lastName: async (data: FullNameParams) => await delay(() => data.lastName, 5),
                    },
                }),
            )
            .pipe(
                writeData((line: string) => {
                    csv.push(line);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(csv, ["fullName;lastName\n", "Robert Hue;Hue\n"]);
                done();
            });
    });

    it("should catch error in transformIntoCSV", (done) => {
        const source = createStream();
        source.push("a");
        source.push(null);

        const transformer = transformIntoCSV({
            columns: {
                error() {
                    throw new Error("Unable to handle data");
                },
            },
        });

        source
            .pipe(transformer)
            .on("data", () => ({}))
            .on("error", (e) => {
                strictEqual(e.message, "Unable to handle data");
                done();
            })
            .on("finish", () => {
                fail();
                done();
            });
    });

    async function toCSV(
        items: Record<string, unknown>[],
        options: TransformIntoCSVOptions<Record<string, unknown>> = {},
    ) {
        let csv = "";
        await oleoduc(
            streamArray(items),
            transformIntoCSV(options),
            writeData((line: string) => {
                csv += line;
            }),
        );
        return csv;
    }

    it("should quote a value holding the separator", async () => {
        strictEqual(await toCSV([{name: "Dupont; Jean", city: "Paris"}]), 'name;city\n"Dupont; Jean";Paris\n');
    });

    it("should quote a value holding a quote, and double the quote", async () => {
        strictEqual(await toCSV([{note: 'il a dit "oui"'}]), 'note\n"il a dit ""oui"""\n');
    });

    it("should quote a value holding a line break", async () => {
        strictEqual(await toCSV([{a: "1 rue\n2e étage", b: "x\ry"}]), 'a;b\n"1 rue\n2e étage";"x\ry"\n');
    });

    it("should quote a column name holding the separator", async () => {
        strictEqual(await toCSV([{"Nom; prénom": "Jean"}]), '"Nom; prénom"\nJean\n');
    });

    it("should quote according to the separator given", async () => {
        strictEqual(await toCSV([{a: "x|y", b: "x;y"}], {separator: "|"}), 'a|b\n"x|y"|x;y\n');
        strictEqual(await toCSV([{a: "x|y", b: "x||y"}], {separator: "||"}), 'a||b\n"x|y"||"x||y"\n');
    });

    it("should escape the value returned by the mapper", async () => {
        strictEqual(await toCSV([{a: "x"}], {mapper: (v) => `${v};${v}`}), '"a;a"\n"x;x"\n');
        strictEqual(await toCSV([{a: "x"}], {mapper: (v) => `"${v}"`}), '"""a"""\n"""x"""\n');
    });

    it("should write a number, an empty string, null and undefined as before", async () => {
        strictEqual(await toCSV([{a: 0, b: 1.5, c: "", d: null, e: undefined}]), "a;b;c;d;e\n0;1.5;;;\n");
    });

    it("should not escape anything when escape is false", async () => {
        strictEqual(
            await toCSV([{name: "Dupont; Jean", note: 'dit "oui"', d: null}], {escape: false}),
            'name;note;d\nDupont; Jean;dit "oui";\n',
        );
    });

    it("should quote a value holding a part of a separator of several characters", async () => {
        strictEqual(await toCSV([{a: "x|", b: "y"}], {separator: "||"}), 'a||b\n"x|"||y\n');
        strictEqual(await toCSV([{a: "x", b: "|y"}], {separator: "||"}), 'a||b\nx||"|y"\n');
        strictEqual(await toCSV([{a: "x,y", b: "x y", c: "xy"}], {separator: ", "}), 'a, b, c\n"x,y", "x y", xy\n');
    });

    it("should reject a separator holding a double quote or a line break when escaping", () => {
        for (const separator of ['"', ";\n", "\r"]) {
            try {
                transformIntoCSV({separator});
                fail();
            } catch (e) {
                strictEqual(
                    (e as Error).message,
                    "The separator cannot hold a double quote or a line break when escaping",
                );
            }
        }
        ok(transformIntoCSV({separator: '"', escape: false}));
    });

    it("should give the mapper the index of the cell, as in 0.9.x", async () => {
        const mapper = ((value: string, index: number) => `${index}:${value}`) as never;

        strictEqual(await toCSV([{a: "x", b: "y"}], {mapper, escape: false}), "0:a;1:b\n0:x;1:y\n");
    });
});
