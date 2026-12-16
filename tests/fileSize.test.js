import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// main.js used to be one 10,000-line file. It is split into src/app/ now; keep
// every source file small enough to read (put new code in a new module).
const MAX_LINES = 1000;

function jsFiles(dir) {
    return readdirSync(dir).flatMap(f => {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) return jsFiles(p);
        return p.endsWith('.js') ? [p] : [];
    });
}

test(`no source file in src/ is longer than ${MAX_LINES} lines`, () => {
    const src = new URL('../src/', import.meta.url).pathname;
    for (const f of jsFiles(src)) {
        const lines = readFileSync(f, 'utf8').split('\n').length;
        assert.ok(lines <= MAX_LINES, `${f.slice(src.length)} has ${lines} lines`);
    }
});

test('main.js stays a small entry point', () => {
    const lines = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').split('\n').length;
    assert.ok(lines <= 600, `main.js has ${lines} lines`);
});
