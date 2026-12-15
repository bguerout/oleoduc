import {Transform, TransformOptions} from "stream";

export type TransformIntoCSVOptions<TInput> = TransformOptions & {
    columns?: Record<string, (data: TInput) => Promise<AllowedCSVType> | AllowedCSVType>;
    bom?: boolean;
    mapper?: ValueMapper;
    separator?: string;
    escape?: boolean;
};
type AllowedCSVType = string | number;
type ValueMapper = (value: AllowedCSVType) => AllowedCSVType;

export function transformIntoCSV<TInput extends Record<string, unknown>>(
    options: TransformIntoCSVOptions<TInput> = {},
): Transform {
    const bom = options.bom;
    const separator = options.separator || ";";
    const columns = options.columns;
    const mapper: ValueMapper = options.mapper || ((v) => v);
    const escape = options.escape !== false;
    if (escape && /["\r\n]/.test(separator)) {
        throw new Error("The separator cannot hold a double quote or a line break when escaping");
    }
    // Any character of the separator: a cell ending with its first one would make it ambiguous
    const separatorCharacters = separator.split("");

    // A cell holding the separator, a quote or a line break is quoted, its quotes doubled (RFC 4180)
    function toCell(value: AllowedCSVType | null | undefined) {
        if (value === null || value === undefined) {
            return "";
        }
        const text = String(value);
        const needsQuotes = /["\r\n]/.test(text) || separatorCharacters.some((c) => text.includes(c));
        if (!escape || !needsQuotes) {
            return text;
        }
        return `"${text.replace(/"/g, '""')}"`;
    }

    function toLine(values: AllowedCSVType[]) {
        // The value returned by the mapper is escaped: it is the content of the cell.
        // The mapper is still given the index of the cell and the line, as in 0.9.x
        return values.map(mapper).map(toCell).join(separator);
    }

    function generateColumnNames(chunk: TInput) {
        return toLine(Object.keys(columns || chunk));
    }

    async function generateColumnValues(chunk: TInput) {
        let values: AllowedCSVType[];
        if (!columns) {
            values = Object.values(chunk) as AllowedCSVType[];
        } else {
            const columnNames = Object.keys(columns);
            values = await Promise.all(columnNames.map((name) => columns[name](chunk)));
        }

        return toLine(values);
    }

    let lines = 0;
    return new Transform({
        objectMode: true,
        transform: async function (chunk: TInput, encoding, cb) {
            try {
                // Only the first chunk matters, counting down from 0 never comes back to 0
                // Stryker disable next-line UpdateOperator: see above
                if (lines++ === 0) {
                    if (bom) {
                        this.push("\ufeff");
                    }
                    this.push(`${generateColumnNames(chunk)}\n`);
                }

                this.push(`${await generateColumnValues(chunk)}\n`);
                cb();
            } catch (e) {
                cb(e as Error);
            }
        },
    });
}
