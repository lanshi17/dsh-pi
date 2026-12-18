import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build, transform } from 'esbuild'
import ts from 'typescript'

const natives = '@oh-my-pi/pi-natives'

async function collectBindings(file, required) {
  // External ESM imports can retain unused specifiers after their callers
  // were tree-shaken. Let esbuild elide those from the remaining JS as TS.
  const js = file.text
  if (!js.includes(natives)) return
  const { code } = await transform(js, { loader: 'ts', format: 'esm' })
  const source = ts.createSourceFile(file.path, code, ts.ScriptTarget.Latest)
  const namespaces = new Set()
  for (const statement of source.statements) {
    if (statement.moduleSpecifier?.text !== natives) continue
    const clause = statement.importClause
    if (clause?.name) namespaces.add(clause.name.text)
    const bindings = clause?.namedBindings ?? statement.exportClause
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text)
    else if (bindings?.elements) {
      for (const name of bindings.elements) required.add((name.propertyName ?? name.name).text)
    } else if (ts.isExportDeclaration(statement)) {
      throw new Error(`Cannot check wildcard exports from ${natives}`)
    }
  }

  function isNativeObject(node) {
    if (ts.isIdentifier(node)) return namespaces.has(node.text)
    if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node)) return isNativeObject(node.expression)
    return ts.isCallExpression(node) && node.arguments[0]?.text === natives &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.text === 'require' || node.expression.text === '__require')
  }

  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.initializer && isNativeObject(node.initializer)) {
      if (ts.isIdentifier(node.name)) namespaces.add(node.name.text)
      else if (ts.isObjectBindingPattern(node.name)) {
        for (const element of node.name.elements) {
          const key = element.propertyName ?? element.name
          if (element.dotDotDotToken || !key.text) throw new Error(`Cannot check dynamic access to ${natives}`)
          required.add(key.text)
        }
      } else throw new Error(`Cannot check dynamic access to ${natives}`)
    } else if (ts.isPropertyAccessExpression(node) && isNativeObject(node.expression)) {
      required.add(node.name.text)
    } else if (ts.isElementAccessExpression(node) && isNativeObject(node.expression)) {
      if (!ts.isStringLiteral(node.argumentExpression)) throw new Error(`Cannot check dynamic access to ${natives}`)
      required.add(node.argumentExpression.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

export async function checkNative(root) {
  // Keep the native package external. Never execute OMP or load its full
  // addon, even when checking an upgrade that the local addon cannot run.
  const { outputFiles } = await build({
    absWorkingDir: root,
    entryPoints: ['@oh-my-pi/pi-tui', './scripts/tui-runtime.mjs'],
    outdir: 'lib',
    write: false,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: [natives, 'bun', 'bun:ffi', '*/package.json'],
    plugins: [{
      name: 'dsh-shutdown',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/postmortem$/ }, ({ importer }) =>
          /[/\\]pi-utils[/\\]src[/\\]index\.ts$/.test(importer)
            ? { path: join(root, 'scripts/tui-shutdown.mjs') } : undefined)
      },
    }],
  })
  const names = new Set()
  for (const file of outputFiles) await collectBindings(file, names)
  const required = [...names].sort()
  const binding = createRequire(import.meta.url)(join(root, 'lib', `dsh-tui.${process.platform}-${process.arch}.node`))
  return { required, missing: required.filter(name => !Object.hasOwn(binding, name)) }
}
