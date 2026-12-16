// Source of the app shell: src/main.js plus the modules split out of it into
// src/app/. Tests that check the main code by text read all of it.
import { readFileSync, readdirSync } from 'node:fs';

export function readAppSource() {
    const root = new URL('../src/', import.meta.url);
    const app = new URL('app/', root);
    const files = readdirSync(app).filter(f => f.endsWith('.js')).sort();
    return [readFileSync(new URL('main.js', root), 'utf8'), ...files.map(f => readFileSync(new URL(f, app), 'utf8'))].join('\n');
}
