// Loads a .ts/.tsx source file for the node test runner: transpiles it with the project's own TypeScript and runs it as
// CommonJS. `mocks` replaces imports by their exact specifier (hooks, services), so a page can be rendered without a browser.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const nodeRequire = createRequire(import.meta.url);
const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

export function loadTsx(relativeToSrc, mocks = {}) {
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    const require = (spec) => {
      if (spec in mocks) return mocks[spec];
      if (!spec.startsWith('.')) return nodeRequire(spec);
      const base = resolve(dirname(file), spec);
      const found = (/\.tsx?$/.test(spec) ? [base] : [`${base}.ts`, `${base}.tsx`]).find((p) => existsSync(p)); // some imports name the extension
      if (!found) throw new Error(`Cannot resolve ${spec} from ${file}`);
      return load(found);
    };
    new Function('require', 'module', 'exports', outputText)(require, module, module.exports);
    return module.exports;
  };
  return load(resolve(SRC, relativeToSrc));
}
