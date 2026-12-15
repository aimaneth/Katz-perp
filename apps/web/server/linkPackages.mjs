import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webModules = path.join(webDir, 'node_modules');
const repoRoot = path.resolve(webDir, '../..');
const linkType = process.platform === 'win32' ? 'junction' : 'dir';
const FALLBACK_MODULES = ['@solana', 'ws', 'chalk', 'commander', 'undici-types'];

function copyDir(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.cpSync(src, dst, { recursive: true, force: true, dereference: true });
}

function removePathSafe(targetPath) {
  let lstat = null;
  try {
    lstat = fs.lstatSync(targetPath);
  } catch {
    return;
  }
  if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
    fs.unlinkSync(targetPath);
  } else {
    fs.rmSync(targetPath, { recursive: true, force: true });
  }
}

function ensureLink(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(path.dirname(dstDir), { recursive: true });
  let lstat = null;
  try {
    lstat = fs.lstatSync(dstDir);
  } catch {}

  if (lstat && lstat.isSymbolicLink()) {
    try {
      const resolved = fs.realpathSync(dstDir);
      if (path.resolve(resolved) === path.resolve(srcDir)) return;
    } catch {}
    fs.unlinkSync(dstDir);
  } else if (lstat && lstat.isDirectory()) {
    fs.rmSync(dstDir, { recursive: true, force: true });
  }

  const target = process.platform === 'win32' ? srcDir : path.relative(path.dirname(dstDir), srcDir);
  try {
    fs.symlinkSync(target, dstDir, linkType);
  } catch (err) {
    if (err?.code !== 'EPERM' && err?.code !== 'ENOTSUP') throw err;
    copyDir(srcDir, dstDir);
  }
}

function syncFallback(pkgModules, rel) {
  fs.mkdirSync(pkgModules, { recursive: true });
  for (const mod of FALLBACK_MODULES) {
    copyDir(path.join(webModules, mod), path.join(pkgModules, mod));
  }
  if (rel === 'packages/bitmae-mcp') {
    const sdkSrc = path.join(repoRoot, 'packages/bitmae-sdk');
    const sdkDst = path.join(pkgModules, '@bitmae/sdk');
    fs.mkdirSync(sdkDst, { recursive: true });
    fs.copyFileSync(path.join(sdkSrc, 'package.json'), path.join(sdkDst, 'package.json'));
    copyDir(path.join(sdkSrc, 'src'), path.join(sdkDst, 'src'));
  }
}

if (fs.existsSync(webModules)) {
  // Remove legacy @katz symlinks and link @bitmae/{sdk,mcp} into apps/web/node_modules
  removePathSafe(path.join(webModules, '@katz'));
  ensureLink(path.join(repoRoot, 'packages/bitmae-sdk'), path.join(webModules, '@bitmae/sdk'));
  ensureLink(path.join(repoRoot, 'packages/bitmae-mcp'), path.join(webModules, '@bitmae/mcp'));

  for (const rel of ['packages/bitmae-sdk', 'packages/bitmae-mcp']) {
    const pkgDir = path.join(repoRoot, rel);
    if (!fs.existsSync(pkgDir)) continue;
    const pkgModules = path.join(pkgDir, 'node_modules');
    let lstat = null;
    try {
      lstat = fs.lstatSync(pkgModules);
    } catch {}

    if (lstat && lstat.isSymbolicLink()) {
      try {
        fs.statSync(pkgModules);
        continue;
      } catch {
        fs.unlinkSync(pkgModules);
      }
    } else if (lstat && lstat.isDirectory()) {
      syncFallback(pkgModules, rel);
      continue;
    }

    const target = process.platform === 'win32' ? webModules : path.relative(pkgDir, webModules);
    try {
      fs.symlinkSync(target, pkgModules, linkType);
    } catch (err) {
      if (err?.code !== 'EPERM' && err?.code !== 'ENOTSUP') {
        throw err;
      }
      syncFallback(pkgModules, rel);
    }
  }
}
