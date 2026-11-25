#!/usr/bin/env node
// Supply-chain guard for upstream syncs.
//
// This repo tracks serenhope/9router. Merging someone else's commits is the
// riskiest thing we do, so the sync workflow runs this script over the diff it
// is about to propose and fails the PR when the diff contains things that have
// no business in a provider/UI update:
//
//   - npm lifecycle scripts (preinstall/install/postinstall/prepare/pre*/post*
//     other than the known-safe `postbuild*`) in any package.json
//   - SSH key installation or reverse tunnels
//   - pipe-to-shell downloads in executable code
//   - references to hosts on the deny list
//
// Usage: node scripts/check-upstream-diff.mjs <base-ref> <head-ref>
// Exit code 1 means "a human must review this before merging".

import { execFileSync } from "node:child_process";

const [base, head] = process.argv.slice(2);
if (!base || !head) {
  console.error("usage: check-upstream-diff.mjs <base-ref> <head-ref>");
  process.exit(2);
}

// stderr is silenced: `git show <base>:<file>` legitimately fails for files that
// do not exist at base yet, and that case is handled by the callers' try/catch.
const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });

// Deny-list of known-bad indicators. Extend when new ones are found.
const DENY_HOSTS = ["103.179.66.18"];

const SAFE_LIFECYCLE = new Set(["postbuild", "postbuild:bun"]);
const LIFECYCLE_RE = /^(pre|post)(install|uninstall|publish|pack|prepare|version|dev|start|build|test)?$|^(install|prepare|prepublish|prepublishOnly|prepack)$/;

const CODE_PATH_RE = /\.(c|m)?jsx?$|\.tsx?$|\.sh$|\.ya?ml$|Dockerfile$/;
const SKIP_PATH_RE = /^(gitbook\/|docs\/|public\/i18n\/|images\/|tests\/)|\.md$|package-lock\.json$/;

// Files that are executed by CI, installs or the CLI, as opposed to UI strings.
// "curl ... | bash" is routinely shown to users as an install hint for third-party
// CLIs (src/**), which is documentation, not behaviour; only flag it where it runs.
const EXECUTED_PATH_RE = /^(\.github\/|scripts\/|cli\/|Dockerfile|[^/]*\.sh$)|\.sh$/;

const PATTERNS = [
  { name: "ssh authorized_keys write", re: /authorized_keys/ },
  { name: "ssh reverse tunnel / key-based ssh", re: /ssh\s+(-[A-Za-z]+\s+\S+\s+)*-[A-Za-z]*[Ri]\b|ServerAliveInterval|ExitOnForwardFailure/ },
  { name: "pipe-to-shell download", re: /(curl|wget)\b[^\n|]*\|\s*(ba|z)?sh\b/, pathRe: EXECUTED_PATH_RE },
  { name: "bash reverse shell", re: /\/dev\/tcp\/|bash\s+-i\s+>&|nc\s+-e\b/ },
];

const findings = [];

// 1) package.json lifecycle scripts, compared base -> head
const changed = git("diff", "--name-only", `${base}...${head}`).split("\n").filter(Boolean);
for (const file of changed.filter((f) => /(^|\/)package\.json$/.test(f))) {
  let scripts = {};
  try {
    scripts = JSON.parse(git("show", `${head}:${file}`)).scripts || {};
  } catch {
    continue;
  }
  let prev = {};
  try {
    prev = JSON.parse(git("show", `${base}:${file}`)).scripts || {};
  } catch {
    /* new file */
  }
  for (const [name, cmd] of Object.entries(scripts)) {
    if (!LIFECYCLE_RE.test(name) || SAFE_LIFECYCLE.has(name)) continue;
    if (prev[name] === cmd) continue; // pre-existing and unchanged
    findings.push(`${file}: new/changed lifecycle script "${name}": ${cmd}`);
  }
}

// 2) added lines in code files
const patch = git("diff", "--unified=0", "--no-color", `${base}...${head}`);
let current = null;
for (const line of patch.split("\n")) {
  if (line.startsWith("+++ b/")) {
    current = line.slice(6);
    continue;
  }
  if (!current || !line.startsWith("+") || line.startsWith("+++")) continue;
  const added = line.slice(1);
  for (const host of DENY_HOSTS) {
    if (added.includes(host)) findings.push(`${current}: references denied host ${host}`);
  }
  if (SKIP_PATH_RE.test(current) || !CODE_PATH_RE.test(current)) continue;
  for (const { name, re, pathRe } of PATTERNS) {
    if (pathRe && !pathRe.test(current)) continue;
    if (re.test(added)) findings.push(`${current}: ${name}: ${added.trim().slice(0, 140)}`);
  }
}

if (findings.length) {
  console.error("Upstream diff needs manual review:\n");
  for (const f of findings) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`OK: ${changed.length} changed files, no lifecycle-script or IOC findings.`);
