import { wait } from "../../../rgthree/common/shared_utils.js";
window.rgthree_tests = window.rgthree_tests || {};
let contexts = [];
let globalMatcher = {};
export function describe(label, fn) {
    if (!label.startsWith("Test")) {
        throw new Error('Test labels should start with "Test"');
    }
    window.rgthree_tests[label] = async (matcher) => {
        if (typeof matcher === "string") {
            matcher = { shouldLabel: matcher };
        }
        globalMatcher = matcher !== null && matcher !== void 0 ? matcher : {};
        await describeRun(label, fn);
        globalMatcher = {};
    };
    return window.rgthree_tests[label];
}
export async function describeRun(label, fn) {
    await wait();
    contexts.push({ label });
    console.group(`[Start] ${contexts[contexts.length - 1].label}`);
    await fn();
    contexts.pop();
    console.groupEnd();
}
export async function should(declaration, fn) {
    if (!contexts[contexts.length - 1]) {
        throw Error("Called should outside of a describe.");
    }
    if ((globalMatcher === null || globalMatcher === void 0 ? void 0 : globalMatcher.shouldLabel) && !declaration.includes(globalMatcher.shouldLabel)) {
        return;
    }
    console.group(`...should ${declaration}`);
    try {
        for (const context of contexts) {
            for (const beforeEachFn of (context === null || context === void 0 ? void 0 : context.beforeEach) || []) {
                await beforeEachFn();
            }
        }
        await fn();
    }
    catch (e) {
        fail(e);
    }
    console.groupEnd();
}
export async function beforeEach(fn) {
    if (!contexts[contexts.length - 1]) {
        throw Error("Called beforeEach outside of a describe.");
    }
    const last = contexts[contexts.length - 1];
    last.beforeEach = (last === null || last === void 0 ? void 0 : last.beforeEach) || [];
    last.beforeEach.push(fn);
}
export function fail(e) {
    log(`X Failure: ${e}`, "color:#600; background:#fdd; padding: 2px 6px;");
}
function log(msg, styles) {
    if (styles) {
        console.log(`%c ${msg}`, styles);
    }
    else {
        console.log(msg);
    }
}
class Expectation {
    constructor(value) {
        this.propertyLabel = "";
        this.expectedLabel = "";
        this.verbLabel = "be";
        this.value = value;
    }
    toBe(labelOrExpected, maybeExpected) {
        const expected = maybeExpected !== undefined ? maybeExpected : labelOrExpected;
        this.propertyLabel = maybeExpected !== undefined ? labelOrExpected : null;
        this.expectedLabel = JSON.stringify(expected);
        this.expectedFn = (v) => v == expected;
        return this.toBeEval();
    }
    toMatchJson(labelOrExpected, maybeExpected) {
        const expected = maybeExpected !== undefined ? maybeExpected : labelOrExpected;
        this.propertyLabel = maybeExpected !== undefined ? labelOrExpected : null;
        this.expectedLabel = JSON.stringify(expected);
        this.expectedFn = (v) => JSON.stringify(JSON.parse(v)) == JSON.stringify(JSON.parse(expected));
        return this.toBeEval();
    }
    toBeUndefined(propertyLabel) {
        this.expectedFn = (v) => v === undefined;
        this.propertyLabel = propertyLabel || "";
        this.expectedLabel = "undefined";
        return this.toBeEval(true);
    }
    toBeNullOrUndefined(propertyLabel) {
        this.expectedFn = (v) => v == null;
        this.propertyLabel = propertyLabel || "";
        this.expectedLabel = "null or undefined";
        return this.toBeEval(true);
    }
    toBeTruthy(propertyLabel) {
        this.expectedFn = (v) => !v;
        this.propertyLabel = propertyLabel || "";
        this.expectedLabel = "truthy";
        return this.toBeEval(false);
    }
    toBeANumber(propertyLabel) {
        this.expectedFn = (v) => typeof v === "number";
        this.propertyLabel = propertyLabel || "";
        this.expectedLabel = "a number";
        return this.toBeEval();
    }
    toContain(labelOrExpected, maybeExpected) {
        const expected = maybeExpected !== undefined ? maybeExpected : labelOrExpected;
        this.propertyLabel = maybeExpected !== undefined ? labelOrExpected : null;
        this.verbLabel = "contain";
        this.expectedLabel = JSON.stringify(expected);
        this.expectedFn = (v) => v.includes(expected);
        return this.toBeEval();
    }
    toMatch(labelOrExpected, maybeExpected) {
        let expected = null;
        if (maybeExpected instanceof RegExp) {
            expected = maybeExpected;
            this.propertyLabel = labelOrExpected;
        }
        else if (labelOrExpected instanceof RegExp) {
            expected = labelOrExpected;
            this.propertyLabel = null;
        }
        if (!expected)
            throw new Error("No RegExp passed to toMatch");
        this.verbLabel = "match";
        this.expectedLabel = expected.toString();
        this.expectedFn = (v) => !!v.match(expected);
        return this.toBeEval();
    }
    toBeEval(strict = false) {
        var _a;
        if ((globalMatcher.expectedProperty !== undefined &&
            ((_a = this.propertyLabel) === null || _a === void 0 ? void 0 : _a.includes(globalMatcher.expectedProperty)) &&
            (globalMatcher.expectedLabel === undefined ||
                globalMatcher.expectedLabel === this.expectedLabel)) ||
            (globalMatcher.expectedProperty === undefined &&
                globalMatcher.expectedLabel !== undefined &&
                globalMatcher.expectedLabel === this.expectedLabel)) {
            return null;
        }
        let evaluation = this.expectedFn(this.value);
        let msg = `Expected ${this.propertyLabel ? this.propertyLabel + ` to ${this.verbLabel} ` : ""}${this.expectedLabel}`;
        msg += evaluation ? "." : `, but was ${JSON.stringify(this.value)}`;
        this.log(evaluation, msg);
        return evaluation;
    }
    async log(value, msg) {
        if (value) {
            log(`🗸 ${msg}`, "color:#060; background:#cec; padding: 2px 6px;");
        }
        else {
            log(`X ${msg}`, "color:#600; background:#fdd; padding: 2px 6px;");
            throw new Error(msg);
        }
    }
}
export function expect(value, msg) {
    const expectation = new Expectation(value);
    if (msg) {
        expectation.log(value, msg);
    }
    return expectation;
}
