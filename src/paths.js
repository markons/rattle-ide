'use strict';
const path = require('path');

/** C:\Users\me\x.rt -> /mnt/c/Users/me/x.rt; Linux paths and \\wsl$ paths are handled too. */
function toWslPath(p) {
  const unc = /^\\\\(?:wsl\$|wsl\.localhost)\\[^\\]+(\\.*)?$/i.exec(p);
  if (unc) return (unc[1] || '\\').replace(/\\/g, '/');
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(p);
  if (drive) return `/mnt/${drive[1].toLowerCase()}/${drive[2].replace(/\\/g, '/')}`;
  return p.replace(/\\/g, '/');
}

/** Quotes one argument for bash. */
function shQuote(s) {
  return /^[A-Za-z0-9_\-./=:,@+%]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The first `name = "..."` of a rattle_library, rattle_binary or other rule in a BUILD file. */
function ruleName(buildText) {
  const m = /\bname\s*=\s*"([^"]+)"/.exec(buildText);
  return m ? m[1] : undefined;
}

/**
 * Finds the crate that holds `file`: the nearest folder above it with a BUILD.bazel, and the
 * Bazel workspace root above that (a folder with MODULE.bazel, REPO.bazel or WORKSPACE).
 * `fs` is { exists(p), read(p) } so this can be tested without a disk.
 */
function findCrate(file, fs, sep = path.sep) {
  const P = sep === '\\' ? path.win32 : path.posix;
  let dir = P.dirname(file);
  let packageDir;
  while (true) {
    if (!packageDir && fs.exists(P.join(dir, 'BUILD.bazel'))) packageDir = dir;
    if (packageDir && ['MODULE.bazel', 'REPO.bazel', 'WORKSPACE'].some((f) => fs.exists(P.join(dir, f)))) {
      const pkg = P.relative(dir, packageDir).split(sep).join('/');
      const name = ruleName(fs.read(P.join(packageDir, 'BUILD.bazel'))) || P.basename(packageDir);
      const root = ['src/main.rt', 'src/lib.rt'].map((r) => P.join(packageDir, ...r.split('/'))).find((r) => fs.exists(r));
      return { workspaceRoot: dir, packageDir, package: pkg, name, root, label: `//${pkg}:${name}` };
    }
    const up = P.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return undefined;
}

/** Replaces ${key} in a command template; unknown keys are left as they are. */
function fillTemplate(template, values) {
  return template.replace(/\$\{([A-Za-z]+)\}/g, (all, k) => (k in values ? values[k] : all));
}

module.exports = { toWslPath, shQuote, ruleName, findCrate, fillTemplate };
