"use strict";

const check = require("./check.cjs");

check(require("oleoduc"), "cjs").catch((e) => {
    console.error(e);
    process.exit(1);
});
