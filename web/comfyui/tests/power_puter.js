import { NodeTypesString } from "../constants.js";
import { ComfyUITestEnvironment } from "../testing/comfyui_env.js";
import { describe, should, beforeEach, expect } from "../testing/runner.js";
import { pasteImageToLoadImageNode } from "../testing/utils_test.js";
const env = new ComfyUITestEnvironment();
function setPowerPuterValue(node, outputType, value) {
    var _a, _b;
    if (value.includes("\n")) {
        value = value.replace(/^\n/gm, "");
        const strip = (_b = (_a = value.match(/^(.*?)\S/)) === null || _a === void 0 ? void 0 : _a[1]) === null || _b === void 0 ? void 0 : _b.length;
        if (strip) {
            value = value.replace(new RegExp(`^.{${strip}}`, "mg"), "");
        }
    }
    node.widgets[1].value = value;
    node.widgets[0].value = outputType;
}
describe("TestPowerPuter", async () => {
    let powerPuter;
    let displayAny;
    await beforeEach(async () => {
        await env.clear();
        powerPuter = await env.addNode(NodeTypesString.POWER_PUTER);
        displayAny = await env.addNode(NodeTypesString.DISPLAY_ANY);
        powerPuter.connect(0, displayAny, 0);
        await env.wait();
    });
    await should("output constants and concatenation", async () => {
        const checks = [
            ["1", "1", "STRING"],
            ['"abc"', "abc", "STRING"],
            ["1 + 2", "3", "STRING"],
            ['"abc" + "xyz"', "abcxyz", "STRING"],
            ["1", "1", "INT"],
            ["1 + 2", "3", "INT"],
            ["1", "1.0", "FLOAT"],
            ["1.3 + 2.8", "4.1", "FLOAT"],
            ["1", "True", "BOOLEAN"],
            ["1 - 1", "False", "BOOLEAN"],
        ];
        for (const data of checks) {
            setPowerPuterValue(powerPuter, data[2], data[0]);
            await env.queuePrompt();
            expect(displayAny.widgets[0].value).toBe(data[0], data[1]);
        }
    });
    await should("handle inputs", async () => {
    });
    await should("handle complex inputs", async () => {
    });
    await should("handle a for loop", async () => {
        setPowerPuterValue(powerPuter, "STRING", `
        a = 0
        b = ''
        for n in range(4):
          a += n
          for m in range(2):
            b += f'{str(n)}-{str(m)}.'
        f'a:{a} b:{b}'
      `);
        await env.queuePrompt();
        expect(displayAny.widgets[0].value).toBe("a:6 b:0-0.0-1.1-0.1-1.2-0.2-1.3-0.3-1.");
    });
    await should("handle assigning with a subscript slice", async () => {
        setPowerPuterValue(powerPuter, "STRING", `
        a = [1,2,0]
        a[a[2]] = 3
        tuple(a)
      `);
        await env.queuePrompt();
        expect(displayAny.widgets[0].value).toBe("(3, 2, 0)");
    });
    await should("handle aug assigning with a subscript slice", async () => {
        setPowerPuterValue(powerPuter, "STRING", `
        a = [1,2,0]
        a[a[2]] += 3
        tuple(a)
      `);
        await env.queuePrompt();
        expect(displayAny.widgets[0].value).toBe("(4, 2, 0)");
    });
    await should("disallow calls to some methods", async () => {
        const imageNode = await pasteImageToLoadImageNode(env);
        imageNode.connect(0, powerPuter, 0);
        setPowerPuterValue(powerPuter, "STRING", `a.numpy().tofile('/tmp/test')
      `);
        await env.queuePrompt();
        expect(document.querySelector('[data-testid="error-overlay"]').textContent).toContain("error message", "Power Puter (rgthree) failed");
    });
    await should("handle boolean operators correctly", async () => {
        const checks = [
            ["1 and 42", "42", "STRING"],
            ["True and [42]", "[42]", "STRING", "toMatchJson"],
            ["a = 42\nTrue and [a]", "[42]", "STRING", "toMatchJson"],
            ["1 and 3 and True and [1] and 42", "42", "STRING"],
            ["1 and 3 and True and [] and 42", "[]", "STRING", "toMatchJson"],
            ["1 and 0 and True and [] and 42", "0", "STRING"],
            ["1 and 2 and False and [] and 42", "False", "STRING"],
            ["b = None\n1 and 2 and True and b and 42", "None", "STRING"],
            ["1 or 42", "1", "STRING"],
            ["0 or 42", "42", "STRING"],
            ["0 or None or False or [] or 42", "42", "STRING"],
            ["b=42\n0 or None or False or [] or b", "42", "STRING"],
            ["b=42\n0 or None or False or [b] or b", "[42]", "STRING", "toMatchJson"],
            ["b=42\n0 or None or True or [b] or b", "True", "STRING"],
            ["1 and 2 and 0 or 5", "5", "STRING"],
            ["None and 1 or True", "True", "STRING"],
            ["0 or False and True", "False", "STRING"],
        ];
        for (const data of checks) {
            setPowerPuterValue(powerPuter, data[2], data[0]);
            await env.queuePrompt();
            expect(displayAny.widgets[0].value)[data[3] || "toBe"](data[0], data[1]);
        }
    });
    await should("use strftime correctly", async () => {
        const imageNode = await pasteImageToLoadImageNode(env);
        imageNode.connect(0, powerPuter, 0);
        setPowerPuterValue(powerPuter, "STRING", `strftime("%A, %d. %B %Y %I:%M%p")
      `);
        await env.queuePrompt();
        expect(displayAny.widgets[0].value).toMatch(/^[A-Z][a-z]+?day, \d+. [A-Z][a-z]+? 20\d\d \d\d:\d\d[AP]M$/);
    });
    await should("now and strftime correctly", async () => {
        const imageNode = await pasteImageToLoadImageNode(env);
        imageNode.connect(0, powerPuter, 0);
        setPowerPuterValue(powerPuter, "STRING", `
       d = now()
       d.strftime("%A, %d. %B %Y %I:%M%p")
      `);
        await env.queuePrompt();
        expect(displayAny.widgets[0].value).toMatch(/^[A-Z][a-z]+?day, \d+. [A-Z][a-z]+? 20\d\d \d\d:\d\d[AP]M$/);
    });
    await should("use datetime directly", async () => {
        const imageNode = await pasteImageToLoadImageNode(env);
        imageNode.connect(0, powerPuter, 0);
        setPowerPuterValue(powerPuter, "STRING", `
       d = datetime.datetime.strptime("2025-10-31 23:59", "%Y-%m-%d %H:%M")
       d.strftime("%A, %d. %B %Y %I:%M%p")
      `);
        await env.queuePrompt();
        expect(displayAny.widgets[0].value).toBe("Friday, 31. October 2025 11:59PM");
    });
});
