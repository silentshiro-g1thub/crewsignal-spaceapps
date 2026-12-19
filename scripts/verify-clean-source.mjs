#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { checkTargetParity } from '../shared/scripts/sync-to-targets.mjs';

const SOURCE_ROOT = path.resolve(import.meta.dirname, '..');
const LEGACY_TARGETS = ['desktop', 'mobile'];

const REQUIRED_ROOT_FILES = [
  '.gitignore',
  'LICENSE',
  'CREDITS.md',
  'THIRD-PARTY-NOTICES.md',
  'README.md',
  path.join('shared', 'package.json'),
  path.join('shared', 'src', 'index.ts'),
  path.join('shared', 'assets', 'fonts', 'FONT-MANIFEST.json'),
];

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.opencode',
  '.codex',
  '.claude',
  'dist',
  'build',
  '.vite',
  '.turbo',
  '.expo',
  '.expo-shared',
  'android',
  'ios',
  'target',
  'test-results',
  'playwright-report',
  'coverage',
  'release-artifacts',
]);

const IGNORED_REL_DIRS = new Set([
  'packages/ui/dist',
  'web/dist',
]);

const TEXT_SCAN_EXTS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.html',
  '.rs',
  '.toml',
  '.yaml',
  '.yml',
  '.md',
  '.txt',
  '.env',
]);

const CODE_SCAN_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

const FORBIDDEN_SECRET_EXTS = [
  '.jks',
  '.keystore',
  '.p12',
  '.mobileprovision',
  '.cer',
  '.key',
  '.pem',
];

const FORBIDDEN_LOCAL_DATA_EXTS = [
  '.sqlite',
  '.sqlite3',
  '.db',
  '.db-wal',
  '.db-shm',
  '.db-journal',
];

const ALLOWED_FIXTURE_JSON = new Set([
  'shared/fixtures/example-backup.json',
  'shared/fixtures/example-draft-recovery.json',
  'shared/fixtures/example-report.json',
]);

// Runtime / source references to external planning/workspace directories must not exist inside source/
const WORKSPACE_REF_PATTERNS = [
  { label: 'parent docs path reference', rx: /(\.\.[/\\])+docs\b/ },
  { label: 'parent plan path reference', rx: /(\.\.[/\\])+plan\b/ },
  { label: 'workspace docs/design import', rx: /['"][^'"]*\/docs\/design\// },
  { label: 'workspace nannystore path reference', rx: /['"][^'"]*plan\/nannystore\.md['"]/ },
];

// Credential / private key markers that must never appear in source/
const SECRET_CONTENT_PATTERNS = [
  { label: 'PEM private key block', rx: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/ },
  { label: 'AWS access key ID', rx: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'GitHub token', rx: /\b(?:ghp_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{22,})\b/ },
  { label: 'Slack token', rx: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  { label: 'Google API key', rx: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
];

const SHARED_FORBIDDEN_IMPORTS = [
  { label: 'react', test: (s) => s === 'react' || s.startsWith('react/') },
  { label: 'react-dom', test: (s) => s === 'react-dom' || s.startsWith('react-dom/') },
  { label: '@tauri-apps/*', test: (s) => s.startsWith('@tauri-apps/') },
  { label: 'indexeddb', test: (s) => /(?:^|\/)indexeddb(?:$|\/)/i.test(s) },
  { label: 'rusqlite', test: (s) => s === 'rusqlite' || s.startsWith('rusqlite/') },
  { label: 'better-sqlite3', test: (s) => s === 'better-sqlite3' || s.startsWith('better-sqlite3/') },
  { label: 'node:fs', test: (s) => s === 'node:fs' || s.startsWith('node:fs/') },
];

const APPLICATION_FORBIDDEN_IMPORTS = [
  { label: 'react', test: (s) => s === 'react' || s.startsWith('react/') },
  { label: 'react-dom', test: (s) => s === 'react-dom' || s.startsWith('react-dom/') },
  { label: '@tauri-apps/*', test: (s) => s.startsWith('@tauri-apps/') },
  { label: 'indexeddb', test: (s) => /(?:^|\/)indexeddb(?:$|\/)/i.test(s) },
  { label: 'rusqlite', test: (s) => s === 'rusqlite' || s.startsWith('rusqlite/') },
  { label: 'better-sqlite3', test: (s) => s === 'better-sqlite3' || s.startsWith('better-sqlite3/') },
];

const VENDORED_SHARED_IMPORT_RX = /^\.\.?\/(?:.*\/)?shared(?:\/|$)/;

const IMPORT_SPECIFIER_RX =
  /(?:\b(?:import|export)\s+(?:type\s+)?(?:[^'";]+?\s+from\s+)?['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\))/g;

function extractImportSpecifiers(text) {
  const specifiers = [];
  for (const match of text.matchAll(IMPORT_SPECIFIER_RX)) {
    const spec = match[1] ?? match[2] ?? match[3];
    if (spec) specifiers.push(spec);
  }
  return specifiers;
}

function checkArchitectureBoundaries(relPath, text) {
  const violations = [];
  const specifiers = extractImportSpecifiers(text);

  if (relPath.startsWith('shared/src/')) {
    for (const spec of specifiers) {
      for (const rule of SHARED_FORBIDDEN_IMPORTS) {
        if (rule.test(spec)) {
          violations.push({ file: relPath, rule: `shared/src must not import ${rule.label} (found "${spec}")` });
        }
      }
    }
  } else if (relPath.startsWith('packages/application/src/')) {
    for (const spec of specifiers) {
      for (const rule of APPLICATION_FORBIDDEN_IMPORTS) {
        if (rule.test(spec)) {
          violations.push({
            file: relPath,
            rule: `packages/application/src must not import ${rule.label} (found "${spec}")`,
          });
        }
      }
    }
  } else if (relPath.startsWith('desktop/src/')) {
    for (const spec of specifiers) {
      if (VENDORED_SHARED_IMPORT_RX.test(spec)) {
        violations.push({
          file: relPath,
          rule: `desktop/src must not import vendored shared copy "${spec}" (use @crewsignal/shared)`,
        });
      }
    }
  }

  return violations;
}

function walkFiles(dirPath, results = []) {
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    const relPath = path.relative(SOURCE_ROOT, fullPath).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name) || IGNORED_REL_DIRS.has(relPath)) continue;
      walkFiles(fullPath, results);
    } else if (entry.isFile()) {
      results.push({ fullPath, relPath, name: entry.name });
    }
  }
  return results;
}

function isTargetCodeOrConfig(relPath) {
  return (
    relPath.startsWith('shared/') ||
    relPath.startsWith('packages/') ||
    relPath.startsWith('web/') ||
    relPath.startsWith('website/') ||
    relPath.startsWith('desktop/') ||
    relPath.startsWith('mobile/')
  );
}

function runChecks() {
  const missingRootFiles = [];
  for (const rel of REQUIRED_ROOT_FILES) {
    if (!fs.existsSync(path.join(SOURCE_ROOT, rel))) {
      missingRootFiles.push(rel.replace(/\\/g, '/'));
    }
  }

  const allFiles = walkFiles(SOURCE_ROOT);
  const workspaceRefViolations = [];
  const boundaryViolations = [];
  const forbiddenFiles = [];
  const secretHits = [];
  const licenseCheck = { ok: false, note: '' };

  for (const file of allFiles) {
    const lowerName = file.name.toLowerCase();

    // Check forbidden secret/signing files or env files (allow .env.example)
    if (
      FORBIDDEN_SECRET_EXTS.some((ext) => lowerName.endsWith(ext)) ||
      (lowerName === '.env' || (lowerName.startsWith('.env.') && lowerName !== '.env.example'))
    ) {
      forbiddenFiles.push({ file: file.relPath, reason: 'secret/signing/env artifact' });
    }

    // Check unignored SQLite DB dumps
    if (FORBIDDEN_LOCAL_DATA_EXTS.some((ext) => lowerName.endsWith(ext))) {
      forbiddenFiles.push({ file: file.relPath, reason: 'local SQLite database dump' });
    }

    // Check non-fixture personal backups/exports committed accidentally
    if (
      (lowerName.includes('personal-backup') ||
        lowerName.includes('crewsignal-backup') ||
        lowerName.includes('crewsignal-report') ||
        lowerName.includes('crewsignal-draft-recovery')) &&
      !ALLOWED_FIXTURE_JSON.has(file.relPath)
    ) {
      forbiddenFiles.push({ file: file.relPath, reason: 'personal backup or report export file' });
    }

    const ext = path.extname(lowerName);
    if (!TEXT_SCAN_EXTS.has(ext) && lowerName !== '.gitignore') continue;

    // Never scan this verification script's own regex definitions
    if (file.relPath === 'scripts/verify-clean-source.mjs') continue;

    const text = fs.readFileSync(file.fullPath, 'utf8');

    // Enforce monorepo architectural import boundaries
    if (CODE_SCAN_EXTS.has(ext)) {
      boundaryViolations.push(...checkArchitectureBoundaries(file.relPath, text));
    }

    const isLockfile =
      file.relPath.endsWith('package-lock.json') || file.relPath.endsWith('pnpm-lock.yaml');

    // Scan codebases (excluding THIRD-PARTY-NOTICES / CREDITS prose) for ../docs or ../plan coupling
    if (isTargetCodeOrConfig(file.relPath) && !isLockfile) {
      for (const { label, rx } of WORKSPACE_REF_PATTERNS) {
        if (rx.test(text)) {
          workspaceRefViolations.push({ file: file.relPath, rule: label });
        }
      }
    }

    if (!isLockfile) {
      for (const { label, rx } of SECRET_CONTENT_PATTERNS) {
        if (rx.test(text)) {
          secretHits.push({ file: file.relPath, rule: label });
        }
      }
    }
  }

  const licensePath = path.join(SOURCE_ROOT, 'LICENSE');
  if (fs.existsSync(licensePath)) {
    const licText = fs.readFileSync(licensePath, 'utf8');
    licenseCheck.ok =
      licText.includes('Apache License') && licText.includes('Version 2.0, January 2004');
    licenseCheck.note = licenseCheck.ok ? 'Apache-2.0 header verified' : 'Missing Apache-2.0 header';
  } else {
    licenseCheck.note = 'LICENSE missing';
  }

  // Legacy vendored target parity checks are non-blocking while desktop/src/shared is retired.
  const parityResults = [];
  for (const target of LEGACY_TARGETS) {
    const targetSharedDir = path.join(SOURCE_ROOT, target, 'src', 'shared');
    const relTargetDir = path.relative(SOURCE_ROOT, targetSharedDir).replace(/\\/g, '/');
    if (!fs.existsSync(targetSharedDir)) {
      parityResults.push({
        target,
        status: 'skipped',
        targetSharedDir: relTargetDir,
      });
      continue;
    }
    const report = checkTargetParity(targetSharedDir);
    parityResults.push({
      target,
      status: report.ok ? 'ok' : 'mismatch',
      ...report,
    });
  }

  const overallOk =
    missingRootFiles.length === 0 &&
    licenseCheck.ok &&
    workspaceRefViolations.length === 0 &&
    boundaryViolations.length === 0 &&
    forbiddenFiles.length === 0 &&
    secretHits.length === 0;

  return {
    overallOk,
    scannedFileCount: allFiles.length,
    missingRootFiles,
    licenseCheck,
    workspaceRefViolations,
    boundaryViolations,
    forbiddenFiles,
    secretHits,
    parityResults,
  };
}

function main() {
  const args = process.argv.slice(2);
  const jsonOutput = args.includes('--json');

  const result = runChecks();

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Clean-source verification (${result.scannedFileCount} files scanned in source/):`);
    console.log(
      `- Root release files: ${result.missingRootFiles.length === 0 ? 'OK' : `MISSING [${result.missingRootFiles.join(', ')}]`}`,
    );
    console.log(`- License check: ${result.licenseCheck.ok ? 'OK' : 'FAIL'} (${result.licenseCheck.note})`);
    console.log(
      `- Workspace sibling references (../docs, ../plan): ${result.workspaceRefViolations.length === 0 ? 'OK (0 hits)' : `FAIL (${result.workspaceRefViolations.length} hits)`}`,
    );
    for (const v of result.workspaceRefViolations) {
      console.log(`    * ${v.file}: ${v.rule}`);
    }
    console.log(
      `- Architectural import boundaries: ${result.boundaryViolations.length === 0 ? 'OK (0 hits)' : `FAIL (${result.boundaryViolations.length} hits)`}`,
    );
    for (const b of result.boundaryViolations) {
      console.log(`    * ${b.file}: ${b.rule}`);
    }
    console.log(
      `- Forbidden secret/signing/DB files: ${result.forbiddenFiles.length === 0 ? 'OK (0 hits)' : `FAIL (${result.forbiddenFiles.length} hits)`}`,
    );
    for (const f of result.forbiddenFiles) {
      console.log(`    * ${f.file}: ${f.reason}`);
    }
    console.log(
      `- Secret token content scan: ${result.secretHits.length === 0 ? 'OK (0 hits)' : `FAIL (${result.secretHits.length} hits)`}`,
    );
    for (const s of result.secretHits) {
      console.log(`    * ${s.file}: ${s.rule}`);
    }
    console.log('- Legacy shared-to-target parity (non-blocking):');
    for (const p of result.parityResults) {
      if (p.status === 'ok') {
        console.log(`    * ${p.target}: OK (${p.totalExpected} files match SHA-256)`);
      } else if (p.status === 'skipped') {
        console.log(`    * ${p.target}: SKIPPED (${p.targetSharedDir} retired/absent)`);
      } else {
        console.log(
          `    * ${p.target}: WARNING mismatch (missing=${p.missing.length}, mismatches=${p.mismatches.length}, extra=${p.extra.length})`,
        );
      }
    }
    console.log(`Overall: ${result.overallOk ? 'PASS' : 'FAIL'}`);
  }

  if (!result.overallOk) {
    process.exit(1);
  }
}

main();
