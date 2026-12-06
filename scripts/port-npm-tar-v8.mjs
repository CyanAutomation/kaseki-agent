import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Temporary port until npm bundles tar 8. Fail closed if the pinned npm
// changes these call sites; never silently ship a partially patched npm.
const dirEdits = [
    ["const tar = require('tar')", "const tar = require('tar')\nconst { Readable } = require('node:stream')"],
    ['const source = tar.c(options, files)', 'const source = Readable.fromWeb(tar.c(options, files))'],
    [`    options.onWriteEntry = (entry) => {
      if (entry.path === 'package.json') {
        entry.absolute = strippedPath
        entry.stat.size = size
        entry.stat.nlink = 1
      }
    }`, `    const markExecutable = options.onWriteEntry
    options.onWriteEntry = (entry) => {
      markExecutable(entry)
      if (entry.path === 'package.json') {
        entry.body = Buffer.from(stripped)
        entry.size = size
        entry.nlink = 1
      }
    }`],
];
const npm11DirEdits = [
  dirEdits[0],
  ['.then(files => tar.c(tarCreateOptions(this.package), files)',
    '.then(files => Readable.fromWeb(tar.c(tarCreateOptions(this.package), files))'],
];
const edits = [
  ['node_modules/pacote/lib/util/tar-create-options.js', [
    [`  filter: (path, stat) => {
    if (isPackageBin(manifest, path)) {
      stat.mode |= 0o111
    }
    return true
  },`, `  onWriteEntry: entry => {
    if (isPackageBin(manifest, entry.path)) {
      entry.mode |= 0o111
    }
  },`],
  ]],
  ['node_modules/pacote/lib/fetcher.js', [
    [`    const extractor = tar.x(this.#tarxOptions({ cwd: dest }))
    const p = new Promise((resolve, reject) => {
      extractor.on('end', () => {
        resolve({
          resolved: this.resolved,
          integrity: this.integrity && String(this.integrity),
          from: this.from,
        })
      })

      extractor.on('error', er => {
        log.warn('tar', er.message)
        log.silly('tar', er)
        reject(er)
      })

      tarball.on('error', er => reject(er))
    })

    tarball.pipe(extractor)
    return p`, `    return tar.x({ ...this.#tarxOptions({ cwd: dest }), input: tarball })
      .then(() => ({
        resolved: this.resolved,
        integrity: this.integrity && String(this.integrity),
        from: this.from,
      }))`],
  ]],
  ['lib/utils/tar.js', [
    ['const stream = tar.t({', 'await tar.t({\n    input: tarball,'],
    ["  stream.end(tarball)\n", ''],
  ]],
  ['lib/commands/stage/download.js', [
    [`    const stream = tar.t({
      onentry (entry) {
        if (entry.path === 'package/package.json') {
          const chunks = []
          entry.on('data', c => chunks.push(c))
          entry.on('end', () => {
            manifestJson = JSON.parse(Buffer.concat(chunks).toString())
          })
        } else {
          entry.resume()
        }
      },
    })
    // node-tar uses Minipass which processes synchronously on .end()
    stream.end(tarballData)`, `    await tar.t({
      input: tarballData,
      async onentry (entry) {
        if (entry.path === 'package/package.json') {
          manifestJson = JSON.parse(await entry.text())
        }
      },
    })`],
  ]],
  ['node_modules/libnpmdiff/lib/tarball.js', [
    ["const { relative } = require('node:path')", "const { relative } = require('node:path')\nconst { buffer } = require('node:stream/consumers')"],
    ['tar.c(tarCreateOptions(manifest), files).concat()', 'buffer(tar.c(tarCreateOptions(manifest), files))'],
  ]],
  ['node_modules/libnpmdiff/lib/untar.js', [
    ['const untar = ({ files, refs }, { filterFiles, item, prefix }) => {\n  tar.list({\n    filter: (path, entry) => {',
      'const untar = ({ files, refs }, { filterFiles, item, prefix }) => {\n  return tar.list({\n    input: item,\n    onentry: async entry => {\n      const { path } = entry'],
    ['content = entry.concat()', 'content = Buffer.from(await entry.bytes())'],
    [`  })
    .on('error', /* istanbul ignore next */ e => {
      throw e
    })
    .end(item)`, '  })'],
    ['    untar({', '    await untar({'],
  ]],
];

export function portNpmTarV8(npmRoot) {
  const version = JSON.parse(readFileSync(path.join(npmRoot, 'package.json'), 'utf8')).version;
  const directoryEdits = { '11.19.1': npm11DirEdits, '12.2.3': dirEdits }[version];
  if (!directoryEdits) throw new Error(`No tar 8 port for npm@${version}; review the bundle before upgrading.`);
  const patched = [['node_modules/pacote/lib/dir.js', directoryEdits], ...edits].map(([relativePath, substitutions]) => {
    const file = path.join(npmRoot, relativePath);
    let source = readFileSync(file, 'utf8');
    for (const [before, after] of substitutions) {
      if (source.split(before).length !== 2) {
        throw new Error(`Cannot port npm to tar 8: expected code not found exactly once in ${file}: ${before.split('\n')[0]}`);
      }
      source = source.replace(before, () => after);
    }
    return [file, source];
  });
  for (const [file, source] of patched) writeFileSync(file, source);
}
