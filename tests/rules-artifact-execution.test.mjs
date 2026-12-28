import test from 'node:test';
import assert from 'node:assert/strict';
import { byRule, scanTree } from './helpers.mjs';

const RULE = 'actions/workflow-run-artifact-execution';
const FILE = '.github/workflows/deploy.yml';
const PIN = '0123456789abcdef0123456789abcdef01234567';
const RUN_ID = '${{ github.event.workflow_run.id }}';

const indent = (text, width) => text.split('\n').map((line) => (line === '' ? line : ' '.repeat(width) + line)).join('\n');
const run = (script, extra = '') => `- run: |\n${indent(script, 4)}${extra === '' ? '' : `\n${indent(extra, 2)}`}`;
const download = (path = 'dist', id = RUN_ID) =>
  `- uses: actions/download-artifact@${PIN}\n  with:\n    run-id: ${id}\n    github-token: \${{ github.token }}${path === null ? '' : `\n    path: ${path}`}`;

function workflow(steps, { on = 'workflow_run:\n    workflows: [build]\n    types: [completed]', job = '' } = {}) {
  const jobLines = job === '' ? '' : `${indent(job, 4)}\n`;
  return `on:\n  ${on}\npermissions:\n  contents: write\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n${jobLines}    steps:\n${steps.map((step) => indent(step, 6)).join('\n')}\n`;
}

async function findings(t, steps, options) {
  const result = await scanTree(t, { [FILE]: workflow(steps, options) });
  assert.deepEqual(result.diagnostics.filter((entry) => entry.code === 'rule-error'), []);
  return byRule(result, RULE);
}

test(`${RULE} reports the command and points at the download`, async (t) => {
  const [finding, ...rest] = await findings(t, [download(null), run('bash ./dist/deploy.sh')]);
  assert.equal(rest.length, 0);
  assert.equal(finding.severity, 'critical');
  assert.equal(finding.cwe, 'CWE-829');
  assert.deepEqual([finding.line, finding.column], [16, 11]);
  assert.match(finding.message, /\.\/dist\/deploy\.sh/);
  assert.match(finding.message, /unpacked over the workspace/);
  assert.deepEqual(finding.related.map((entry) => [entry.line, entry.column, entry.kind]), [[11, 15, 'actions/artifact-download']]);
});

const RUNS = {
  'bash with a file': 'bash dist/a.sh',
  'bash with options': 'bash -euxo pipefail dist/a.sh',
  'sh behind sudo and env': 'sudo -E env MODE=ci sh dist/a.sh',
  'a file by its path': 'chmod +x dist/tool\n./dist/tool --version',
  'source': 'source dist/env.sh',
  'a dot': '. ./dist/env.sh',
  'node': 'node dist/a.js',
  'node with a preloaded file': 'node --require ./dist/hook.js index.js',
  'node with a preloaded file behind an equals sign': 'node --require=./dist/hook.js scripts/deploy.js',
  'node with an imported file behind an equals sign': 'node --import=./dist/hook.mjs scripts/deploy.js',
  'python': 'python3 dist/a.py --flag',
  'a python module in the folder': 'cd dist && python -m pytest tests',
  'a python module behind options': 'cd dist/src\npython3.12 -W ignore -um build',
  'a python module without a space': 'cd dist && python3 -mpytest tests',
  'ruby': 'ruby dist/a.rb',
  'npm ci after cd': 'cd dist && npm ci',
  'npm with a prefix': 'npm --prefix dist run build',
  'npm install with a prefix': 'npm install --prefix=dist',
  'pnpm in a folder': 'pnpm -C dist install',
  'a hook that node loads before it checks a file': 'node --check --require ./dist/hook.js scripts/deploy.js',
  'a checked file that runs afterwards': 'bash -n dist/a.sh && bash dist/a.sh',
  'a file with an option that only looks like a check': 'bash dist/a.sh -n',
  'perl with a check, because BEGIN blocks run': 'perl -c dist/a.pl',
  'php with a file option': 'php -f dist/a.php',
  'command in front of a file': 'command ./dist/tool',
  'a global npm install of a package file': 'npm install -g ./dist/package.tgz',
  'a global pnpm add of a package file': 'pnpm add --global ./dist/package.tgz',
  'npm install of a package file': 'npm install ./dist/package.tgz',
  'yarn without a command': 'cd dist\nyarn',
  'make in a folder': 'make -C dist all',
  'make with a file': 'make -f dist/Makefile',
  'a file on standard input': 'bash < dist/a.sh',
  'a pipe into a shell': 'cat dist/a.sh | bash',
  'process substitution': 'source <(cat dist/env.sh)',
  'eval of a file': 'eval "$(cat dist/env.sh)"',
  'a nested shell': 'bash -c "cd dist && ./a.sh"',
  'a command substitution': 'VERSION=$(node dist/version.js)',
  'a shell variable': 'DIR=dist\nbash "$DIR/a.sh"',
  'a loop': 'for f in dist/*.sh; do bash "$f"; done',
  'a branch': 'if [ -f dist/a.sh ]; then bash dist/a.sh; fi',
  'the workspace variable': 'cd /tmp\nbash "$GITHUB_WORKSPACE/dist/a.sh"',
  'the workspace expression': 'bash ${{ github.workspace }}/dist/a.sh',
  'a subshell': '(cd dist; ./a.sh)',
  'a function': 'deploy() {\n  bash dist/a.sh\n}\ndeploy',
  'an archive in the folder': 'unzip dist/site.zip -d site\nbash site/a.sh',
  'a tarball unpacked without a dash': 'tar xzf dist/site.tgz\nnpm ci',
  'a tarball unpacked with long options': 'tar --extract --file=dist/site.tgz --directory=out\n./out/run',
  'a tarball with the letters apart': 'tar -v -x -f dist/site.tgz\nnpm ci',
  'a plain unzip': 'unzip dist/site.zip\nnpm ci',
  'unzip with options': 'unzip -qo dist/site.zip -d site\nbash site/a.sh',
  'node with an env file': 'node --env-file .env dist/deploy.js',
  'node with an optional env file': 'node --env-file-if-exists .env dist/deploy.js',
  'a tarball with an attached folder': 'tar -xzf dist/site.tgz -Cout\n./out/run',
  'a tarball with the folder in a group': 'tar -xzC out -f dist/site.tgz\n./out/run',
  'a tarball with the folder in a group without a dash': 'tar xzCf out dist/site.tgz\n./out/run',
  'a tarball with a C in an attached file name': 'tar -xf./dist/Cache.tgz\nnpm ci',
  'unzip with an attached folder': 'unzip dist/site.zip -dout\n./out/run',
  'unzip with the folder in a group': 'unzip -qd out dist/site.zip\n./out/run',
  'a tarball in the folder': 'mkdir out\ntar -xzf dist/site.tgz -C out\n./out/run',
};

for (const [name, script] of Object.entries(RUNS)) {
  test(`${RULE} reports ${name}`, async (t) => {
    assert.equal((await findings(t, [download(), run(script)])).length, 1);
  });
}

const READS = {
  'cat': 'cat dist/pr.txt',
  'a number read into a variable': 'PR=$(cat dist/pr.txt)\ngh pr comment "$PR" --body-file dist/comment.md',
  'jq and grep': 'jq -r .number dist/pr.json | grep -E "^[0-9]+$"',
  'a file as data for a script': 'node scripts/comment.js dist/report.json',
  'a file as input for inline code': 'cat dist/report.json | python3 -c "import json, sys; print(json.load(sys.stdin))"',
  'unpacking': 'unzip dist/site.zip -d site\nls site',
  'a tarball that is created': 'tar -czf bundle.tgz dist\nnpm ci',
  'a tarball created without a dash': 'tar czf max.tgz dist\nnpm ci',
  'a created tarball with an x in its name': 'tar -cfx.tgz dist\nnpm ci',
  'a tarball that is listed': 'tar -tzf dist/site.tgz\ntar --list -f dist/site.tgz\nnpm ci',
  'a tarball that is printed': 'tar -xzOf dist/site.tgz pr.txt\nnpm ci',
  'an archive that is listed or tested': 'unzip -l dist/a.zip\nunzip -tq dist/a.zip\nunzip -v dist/a.zip\nunzip -Z1 dist/a.zip\nnpm ci',
  'an archive that is printed': 'unzip -p dist/a.zip pr.txt\nunzip -qp dist/a.zip pr.txt\nnpm ci',
  'a syntax check in a shell': 'bash -n dist/a.sh\nsh -n dist/a.sh\nbash -eno pipefail dist/a.sh\nbash -n < dist/a.sh\ncat dist/a.sh | bash -n',
  'a syntax check in node': 'node --check dist/a.js\nnode -c dist/a.js\nnode --check -- dist/a.js',
  'a syntax check in php': 'php -l dist/a.php\nphp -l -f dist/a.php',
  'a syntax check in ruby': 'ruby -c dist/a.rb\nruby -wc dist/a.rb',
  'a lookup with command': 'command -v ./dist/tool\nif command -pV ./dist/tool; then ls; fi',
  'global npm packages from the registry': 'cd dist\nnpm install -g typescript',
  'a preloaded file from the repository': 'node --require=./scripts/hook.js scripts/deploy.js dist/data.json',
  'npm behind a tarball with an attached folder': 'tar -xzf dist/site.tgz -Cout\nnpm ci',
  'npm behind a tarball with the folder in a group': 'tar -xzC out -f dist/site.tgz\nnpm ci',
  'npm behind a tarball with the folder in a group without a dash': 'tar xzfC dist/site.tgz out\ntar xzCf out dist/site.tgz\ntar xC out -f dist/site.tgz\nnpm ci',
  'npm behind unzip with an attached folder': 'unzip dist/site.zip -dout\nunzip -qodout dist/site.zip\nnpm ci',
  'npm behind unzip with the folder in a group': 'unzip -qd out dist/site.zip\nnpm ci',
  'a script from the repository with an env file from the artifact': 'node --env-file dist/.env scripts/deploy.js',
  'a script from the repository': 'bash scripts/deploy.sh',
  'a folder with a similar name': 'bash dist-tools/deploy.sh',
  'a file above the folder': 'cd dist\nbash ../scripts/deploy.sh',
  'a python module in the repository': 'python -m pytest dist',
  'a python module above the folder': 'cd dist\ncd ..\npython -m pytest',
  'a python module that ignores the folder': 'cd dist\npython -I -m json.tool a.json\npython3 -Pm json.tool a.json',
  'npm in the repository': 'npm ci\nnpm run deploy -- dist',
  'a cd inside a subshell': '(cd dist; ls)\nnpm ci',
  'npm behind popd': 'pushd dist\nls\npopd\nnpm ci',
  'npm without scripts': 'npm ci --prefix dist --ignore-scripts',
  'an npm query': 'cd dist\nnpm view sentinel-lint version',
  'a comment and a string': '# bash dist/a.sh\necho "run bash dist/a.sh"',
  'a here-document': 'cat > note.txt <<EOF\nbash dist/a.sh\nEOF',
  'a pattern of a case': 'case "$MODE" in\n  dist/a.sh) echo no;;\nesac',
};

for (const [name, script] of Object.entries(READS)) {
  test(`${RULE} accepts ${name}`, async (t) => {
    assert.deepEqual(await findings(t, [download(), run(script)]), []);
  });
}

test(`${RULE} follows a download into the workspace root`, async (t) => {
  assert.equal((await findings(t, [download(null), run('npm ci\nbash scripts/deploy.sh\ncat pr.txt')])).length, 2);
  const outside = download('${{ runner.temp }}/pr');
  assert.deepEqual(await findings(t, [outside, run('npm ci\nbash scripts/deploy.sh')]), []);
  assert.equal((await findings(t, [outside, run('bash "$RUNNER_TEMP/pr/a.sh"\nbash ${{ runner.temp }}/pr/b.sh')])).length, 2);
});

test(`${RULE} accepts global packages from the registry over an artifact in the workspace`, async (t) => {
  assert.deepEqual(await findings(t, [download(null), run('npm install -g pnpm typescript@5 @scope/tool\npnpm add -g vite')]), []);
  assert.equal((await findings(t, [download(null), run('npm install -g ./tool')])).length, 1);
});

test(`${RULE} follows working directories and outputs`, async (t) => {
  assert.equal((await findings(t, [download(), run('npm ci', 'working-directory: dist')])).length, 1);
  assert.equal((await findings(t, [download(), run('./a.sh')], { job: 'defaults:\n  run:\n    working-directory: ./dist' })).length, 1);
  assert.equal((await findings(t, [download('${{ env.OUT }}'), run('bash "$OUT/a.sh"')], { job: 'env:\n  OUT: dist' })).length, 1);
  const named = download().replace('- uses', '- id: dl\n  uses');
  assert.equal((await findings(t, [named, run('bash ${{ steps.dl.outputs.download-path }}/a.sh')])).length, 1);
  assert.equal((await findings(t, [download(), '- uses: ./dist/action'])).length, 1);
  assert.deepEqual(await findings(t, [download(), '- uses: ./.github/actions/deploy']), []);
});

test(`${RULE} reads gh run download`, async (t) => {
  const reported = async (script, extra) => (await findings(t, [run(script, extra)])).length;
  assert.equal(await reported(`gh run download ${RUN_ID} -n site -D dist\nbash dist/a.sh`), 1);
  assert.equal(await reported('gh run download "$RUN_ID" --dir=dist\nbash dist/a.sh', `env:\n  RUN_ID: ${RUN_ID}`), 1);
  assert.equal(await reported(`ID=${RUN_ID}\ngh run download "$ID"\nnpm ci`), 1);
  assert.equal(await reported(`gh run download ${RUN_ID} -D dist\ncat dist/pr.txt`), 0);
  for (const option of ['-Ddist', '-D=dist']) {
    assert.equal(await reported(`gh run download ${RUN_ID} ${option}\nnpm ci`), 0, option);
    assert.equal(await reported(`gh run download ${RUN_ID} ${option}\nbash dist/a.sh`), 1, option);
  }
  assert.equal(await reported('gh run download 123 -D dist\nbash dist/a.sh'), 0);
  assert.equal(await reported('gh run download "$GITHUB_RUN_ID" -D dist\nbash dist/a.sh'), 0);
  assert.equal(await reported(`bash dist/a.sh\ngh run download ${RUN_ID} -D dist`), 0);
  const [finding] = await findings(t, [run(`gh run download ${RUN_ID} -D dist`), run('bash dist/a.sh')]);
  assert.deepEqual(finding.related.map((entry) => [entry.line, entry.column]), [[12, 11]]);
});

test(`${RULE} accepts artifacts of the same run and other triggers`, async (t) => {
  const same = `- uses: actions/download-artifact@${PIN}\n  with:\n    path: dist`;
  assert.deepEqual(await findings(t, [same, run('bash dist/a.sh')]), []);
  assert.deepEqual(await findings(t, [download('dist', '${{ github.run_id }}'), run('bash dist/a.sh')]), []);
  assert.deepEqual(await findings(t, [download(), run('bash dist/a.sh')], { on: 'push:' }), []);
  assert.deepEqual(await findings(t, [run('bash dist/a.sh'), download()]), []);
});

const GUARDS = [
  "github.event.workflow_run.event == 'push'",
  "${{ github.event.workflow_run.event == 'push' }}",
  "github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push'",
  'github.event.workflow_run.head_repository.full_name == github.repository',
  'github.repository == github.event.workflow_run.head_repository.full_name',
  'github.event.workflow_run.head_repository.id == github.repository_id',
  'github.repository_id == github.event.workflow_run.head_repository.id',
  "github.event.workflow_run.event == 'push' && (success() || failure())",
  "github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'schedule'",
];
const NO_GUARDS = [
  "github.event.workflow_run.conclusion == 'success'",
  "github.event.workflow_run.head_branch == 'main'",
  "github.event.workflow_run.event == 'pull_request'",
  "github.event.workflow_run.event != 'push'",
  "github.event.workflow_run.event == 'push' || github.event.workflow_run.conclusion == 'success'",
  "${{ github.event.workflow_run.event == 'push' }} && true",
  "\"!(github.event.workflow_run.event == 'push')\"",
  "github.event_name == 'push'",
  'github.event.workflow_run.head_repository.id != github.repository_id',
  'github.event.workflow_run.head_repository.id == github.repository_owner_id',
  // A fork can have a parent that opens the pull request, and the parent is no fork.
  '"!github.event.workflow_run.head_repository.fork"',
  'github.event.workflow_run.head_repository.fork == false',
];

test(`${RULE} accepts jobs and steps for trusted builds only`, async (t) => {
  for (const guard of GUARDS) {
    assert.deepEqual(await findings(t, [download(), run('bash dist/a.sh')], { job: `if: ${guard}` }), [], guard);
    assert.deepEqual(await findings(t, [download(), run('bash dist/a.sh', `if: ${guard}`)]), [], guard);
    assert.deepEqual(await findings(t, [`${download()}\n  if: ${guard}`, run('bash dist/a.sh')]), [], guard);
  }
});

test(`${RULE} does not take other conditions for a guard`, async (t) => {
  for (const guard of NO_GUARDS) {
    assert.equal((await findings(t, [download(), run('bash dist/a.sh')], { job: `if: ${guard}` })).length, 1, guard);
  }
});

test(`${RULE} does not take a branch filter for a guard`, async (t) => {
  const on = 'workflow_run:\n    workflows: [build]\n    branches: [main]';
  assert.equal((await findings(t, [download(), run('bash dist/a.sh')], { on })).length, 1);
});

test(`${RULE} accepts jobs that need a job for trusted builds`, async (t) => {
  const steps = [download(), run('bash dist/a.sh')].map((step) => indent(step, 6)).join('\n');
  const reported = async (check, job, more = '') => {
    const text = `on: workflow_run\njobs:\n  deploy:\n${indent(job, 4)}\n    steps:\n${steps}\n  check:\n    if: ${check}\n    steps: [{run: ls}]\n${more}`;
    return byRule(await scanTree(t, { [FILE]: text }), RULE).length;
  };
  const push = "github.event.workflow_run.event == 'push'";
  assert.equal(await reported(push, 'needs: check'), 0);
  assert.equal(await reported(push, 'needs: [other, check]'), 0);
  assert.equal(await reported(push, "needs: check\nif: success() && github.actor != 'always()'"), 0);
  assert.equal(await reported(push, 'needs: next', '  next: {needs: check, steps: [{run: ls}]}\n'), 0);

  assert.equal(await reported("github.event.workflow_run.conclusion == 'success'", 'needs: check'), 1);
  assert.equal(await reported(push, 'needs: other'), 1);
  for (const condition of ['success()', 'success( ) && true', '(success())', '${{ success() }}', 'github.actor && (a || b) && Success()', "success() && github.actor != '!success()'"]) {
    assert.equal(await reported(push, `needs: check\nif: ${condition}`), 0, condition);
  }
  for (const condition of [
    'always()', '"!cancelled()"', 'failure() || success()', "${{ always() && github.actor != 'a' }}",
    '"!success()"', '"! success()"', '"!(success())"', "${{ !success() }}", 'success() == false', 'false == success()', '(success()) != true',
    "success() || github.actor == 'a'", '(a && success()) == (b && success())', "contains(success(), 'false')", '${{ success() }} && true',
  ]) {
    assert.equal(await reported(push, `needs: check\nif: ${condition}`), 1, condition);
  }
  assert.equal(await reported(push, 'needs: next', '  next: {needs: check, if: always(), steps: [{run: ls}]}\n'), 1);
  assert.equal(await reported('always()', 'needs: next', '  next: {needs: deploy, steps: [{run: ls}]}\n'), 1);
});

test(`${RULE} reads two jobs that share one definition apart`, async (t) => {
  const steps = [run('bash dist/a.sh'), download()].map((step) => indent(step, 6)).join('\n');
  const text = `on: workflow_run\njobs:\n  a: &a\n    steps:\n${steps}\n  b: *a\n`;
  assert.deepEqual(byRule(await scanTree(t, { [FILE]: text }), RULE), []);
});

test(`${RULE} knows that a later checkout cleans its folder`, async (t) => {
  const checkout = `- uses: actions/checkout@${PIN}`;
  assert.deepEqual(await findings(t, [download(null), checkout, run('npm ci')]), []);
  assert.equal((await findings(t, [checkout, download(null), run('npm ci')])).length, 1);
  assert.equal((await findings(t, [download(null), `${checkout}\n  with:\n    clean: false`, run('npm ci')])).length, 1);
  assert.equal((await findings(t, [download(null), `${checkout}\n  if: github.ref == 'refs/heads/main'`, run('npm ci')])).length, 1);
  const inFolder = `${checkout}\n  with:\n    path: repo`;
  assert.equal((await findings(t, [download(null), inFolder, run('npm ci --prefix repo\nnpm ci')])).length, 1);
  assert.equal((await findings(t, [download('${{ runner.temp }}/pr'), checkout, run('bash "$RUNNER_TEMP/pr/a.sh"')])).length, 1);
});

test(`${RULE} keeps jobs apart and reads aliases and Windows jobs`, async (t) => {
  const text = workflow([download()]) + `  other:\n    runs-on: ubuntu-latest\n    steps:\n${indent(run('bash dist/a.sh'), 6)}\n`;
  assert.deepEqual(byRule(await scanTree(t, { [FILE]: text }), RULE), []);
  assert.deepEqual(await findings(t, [download(), run('bash dist/a.sh', 'shell: pwsh')]), []);
  const flow = `on: [workflow_run]\njobs: {a: {runs-on: ubuntu-latest, steps: [{uses: Actions/Download-Artifact@v4, with: {Run-ID: "\${{ github['event'].workflow_run.id }}", path: dist}}, {run: bash dist/a.sh}]}}\n`;
  assert.equal(byRule(await scanTree(t, { [FILE]: flow }), RULE).length, 1);
});

test(`${RULE} takes its own private characters for plain text in a file`, async (t) => {
  for (const char of ['\ue000', '\ue001', '\ue002', '\ue100', '\ue101', '\ue7ff']) {
    // The finding behind it is still there, and the characters stand for nothing.
    const script = `bash ${char}/a.sh\nbash ${char}dist/a.sh\nX=${char}\ncd $X\ncd ..\necho \${{ github.sha }} ${char}\nbash dist/b.sh`;
    const [finding, ...rest] = await findings(t, [download(), run(script, `env:\n  Y: ${char}`)]);
    assert.equal(rest.length, 0);
    assert.match(finding.message, /dist\/b\.sh/);
    assert.equal((await findings(t, [download(char), run(`bash ${char}/a.sh\nbash "$Y/a.sh"`, `env:\n  Y: ${char}`)])).length, 2);
  }
});

test(`${RULE} reads a shared script in each folder and shell again`, async (t) => {
  const shared = run('./a.sh').replace('run: |', 'run: &x |');
  // Every use is reported at the script itself, so each one gets its own workflow here.
  const uses = [['', 0], [', working-directory: dist', 1], [', working-directory: dist, shell: sh', 1], [', working-directory: dist, shell: pwsh', 0]];
  for (const [more, count] of uses) {
    assert.equal((await findings(t, [download(), shared, `- {run: *x${more}}`])).length, count, more);
  }
  const id = run('gh run download ${{ env.ID }} -D new\nbash new/a.sh', `env:\n  ID: 1`).replace('run: |', 'run: &x |');
  assert.equal((await findings(t, [id, `- {run: *x, env: {ID: "${RUN_ID}"}}`])).length, 1);
});

test(`${RULE} says when a script is too long to read in full`, async (t) => {
  const text = workflow([download(), run('bash dist/a.sh\n'.repeat(20_000))]);
  const result = await scanTree(t, { [FILE]: text });
  assert.ok(byRule(result, RULE).length > 0);
  assert.ok(result.incomplete.some((entry) => entry.code === 'shell-parser-work-limit'));
});

const EXTRA_FILES = [
  ['npx ./dist/pkg.tgz', 'npx ./repo/pkg.tgz'],
  ['npx --yes ./dist', 'npx --yes ./repo'],
  ['java -jar dist/app.jar', 'java -jar repo/app.jar dist/app.jar'],
  ['bun dist/x.js', 'bun repo/x.js dist/x.js'],
  ['deno run dist/x.ts', 'deno run repo/x.ts dist/x.ts'],
  ['go run ./dist/main.go', 'go run ./repo/main.go ./dist/data.json'],
  ['cd dist && pytest', 'cd repo && pytest'],
  ['npm install file:dist/pkg', 'npm install file:repo/pkg'],
  ['pnpm add file:dist/pkg', 'pnpm add file:repo/pkg'],
  ['yarn add file:dist/pkg', 'yarn add file:repo/pkg'],
  ['yarn add link:dist/pkg', 'yarn add link:repo/pkg'],
  ['yarn add local@link:dist/pkg', 'yarn add local@link:repo/pkg'],
  ['yarn add portal:dist/pkg', 'yarn add portal:repo/pkg'],
  ['yarn add local@portal:dist/pkg', 'yarn add local@portal:repo/pkg'],
  ['yarn global add ./dist/x.tgz', 'yarn global add ./repo/x.tgz'],
  ['java --class-path repo -Xmx1g -jar dist/app.jar', 'java --class-path dist/lib Main'],
  ['bun --cwd dist run --env-file .env ./x.js', 'bun --cwd repo run ./x.js'],
  ['deno run --config config.json --allow-read=repo dist/x.ts', 'deno run --config dist/deno.json repo/x.ts'],
  ['go -C dist run -tags ci ./main.go', 'go -C repo run -tags ci ./main.go'],
  ['npx -p ./dist/pkg.tgz tool', 'npx -p ./repo/pkg.tgz tool ./dist'],
  ['npx --package=./dist/pkg.tgz tool', 'npx --package=org/dist tool'],
  ['java -XX:+UseG1GC -Dverbose -jar dist/app.jar', 'java -XX:+UseG1GC -Dverbose=dist/x -jar repo/app.jar'],
  ['deno run -RW --unstable-kv dist/x.ts', 'deno run -RW=dist npm:tool dist/x.ts'],
  ['deno dist/x.ts', 'deno fmt dist/x.ts'],
  ['pytest dist/tests -q', 'pytest repo/tests --junitxml dist/report.xml'],
  ['pnpm add --config ./dist/pkg.tgz', 'pnpm add --config ./repo/pkg.tgz'],
];

for (const [script, clean] of EXTRA_FILES) {
  test(`${RULE} follows ${script}`, async (t) => {
    assert.equal((await findings(t, [download(), run(script)])).length, 1);
    assert.deepEqual(await findings(t, [download(), run(clean)]), []);
  });
}

const EXTRA_ARCHIVES = [
  ['tar -x < dist/a.tar', 'tar -x < repo/a.tar'],
  ['cat dist/a.tar | tar -x', 'cat repo/a.tar | tar -x'],
  ['gunzip -c dist/a.tar.gz | tar -x', 'gunzip -c repo/a.tar.gz | tar -x'],
  ['cat -- dist/a.tar | tar xf -', 'cat dist/a.tar | tar xf repo/a.tar'],
  ['gunzip < dist/a.tar.gz | tar -x', 'gunzip dist/a.tar.gz | tar -x'],
  ['gzip -dc dist/a.tar.gz | tar -x', 'gzip -c dist/a.tar.gz | tar -x'],
  ['zcat dist/a.tar.gz | tar -x', 'zcat repo/a.tar.gz | tar -x'],
  ['tar --extract --file=- 0< dist/a.tar', 'tar --extract --file=- 3< dist/a.tar'],
  ['tar -x -C out < dist/a.tar', 'tar -x -C other < dist/a.tar'],
];

for (const [script, clean] of EXTRA_ARCHIVES) {
  test(`${RULE} follows the archive in ${script}`, async (t) => {
    const execute = script.includes('-C out') ? 'cd out && npm ci' : 'npm ci';
    const [finding, ...rest] = await findings(t, [download(), run(`${script}\n${execute}`)]);
    assert.equal(rest.length, 0);
    assert.match(finding?.message ?? '', /npm ci/);
    assert.deepEqual(finding.related.map((entry) => entry.kind), ['actions/artifact-download']);
    assert.deepEqual(await findings(t, [download(), run(`${clean}\n${execute}`)]), []);
  });
}

const EXTRA_BUILDS = [
  ['cargo build', 'cargo build --manifest-path /tmp/repo/Cargo.toml', 'cargo build --manifest-path=dist/Cargo.toml --target-dir repo'],
  ['go build ./...', 'go -C /tmp/repo build ./...', 'go -C dist build -o ../repo/tool ./...'],
  ['cargo +nightly clippy', 'cargo +nightly test --manifest-path /tmp/repo/Cargo.toml', 'cargo +nightly test --no-fail-fast --manifest-path dist/Cargo.toml'],
  ['go test -race -count 1 ./...', 'go -C /tmp/repo test ./...', 'go -C dist generate ./...'],
  ['gradle bootJar', 'gradle -p /tmp/repo :a:b:build', 'gradle -p dist :a:b:assembleRelease'],
  ['bundle', 'bundle --gemfile /tmp/repo/Gemfile', 'bundle --gemfile dist/Gemfile'],
  ['composer update', 'composer update -d /tmp/repo', 'composer -d dist update'],
  ['mvn package', 'mvn package -f /tmp/repo/pom.xml', 'mvn --file=dist/pom.xml -DskipTests package'],
  ['gradle build', 'gradle build -p /tmp/repo', 'gradle --project-dir dist --max-workers 2 build'],
  ['bundle install', 'bundle install --gemfile /tmp/repo/Gemfile', 'bundle install --gemfile=dist/Gemfile --jobs 2'],
  ['composer install', 'composer install -d /tmp/repo', 'composer -ddist install --no-interaction'],
  ['poetry install', 'poetry install -C /tmp/repo', 'poetry --directory=dist install --no-root'],
  ['poetry install --only main', 'poetry install --project /tmp/repo', 'poetry -Pdist install --only main'],
];

for (const [script, clean, selected] of EXTRA_BUILDS) {
  test(`${RULE} follows the project in ${script}`, async (t) => {
    assert.equal((await findings(t, [download(null), run(script)])).length, 1);
    assert.equal((await findings(t, [download(), run(selected)])).length, 1);
    assert.deepEqual(await findings(t, [download(null), run(clean)]), []);
    assert.deepEqual(await findings(t, [download(), run(script)]), []);
  });
}

test(`${RULE} accepts inspection and ignores operands that are only option values`, async (t) => {
  const commands = [
    'npx --script-shell ./dist/shell --help', 'java --dry-run -jar dist/app.jar',
    'java -version -jar dist/app.jar', 'bun --cwd dist --version',
    'deno check dist/x.ts', 'deno run --help dist/x.ts',
    'go run -n ./dist/main.go', 'cd dist && pytest --version',
    'cargo --version', 'cargo +nightly fmt', 'go version', 'go vet ./...', 'gradle buildEnvironment', 'bundle -v', 'bundle config set path x', 'mvn --version', 'gradle tasks', 'bundle list',
    'composer show', 'poetry show', 'cargo build --help', 'go build -n ./...',
    'mvn help:effective-pom', 'gradle --version build', 'bundle install --help',
    'composer install --dry-run', 'poetry install --dry-run', 'yarn global list',
    'yarn global add registry-package', 'npm install -g org/dist',
  ];
  assert.deepEqual(await findings(t, [download(null), run(commands.join('\n'))]), []);
  const onlyValues = 'npm install --cache file:dist/pkg\npnpm add --filter file:dist/pkg\nyarn global add --prefix ./dist/x.tgz registry-package';
  assert.deepEqual(await findings(t, [download(), run(onlyValues)]), []);
});

test(`${RULE} accepts tar that does not extract its artifact input`, async (t) => {
  const commands = [
    'tar -t < dist/a.tar', 'gunzip -c dist/a.tar.gz | tar -xO', 'tar --help -x < dist/a.tar',
    'tar -xf repo/a.tar < dist/a.tar', 'tar -x < dist/a.tar < repo/a.tar',
    'tar -xf repo/a.tar dist/member.txt',
    'cat dist/a.tar | tar -x < repo/a.tar', 'ls dist/a.tar | tar -x',
    'cat dist/a.tar | grep -v note | tar -x', 'cat dist/a.tar > repo/a.tar | tar -x',
    'gunzip -t dist/a.tar.gz | tar -x', 'cat dist/a.tar | tar -x <<EOF\ndata\nEOF',
  ];
  assert.deepEqual(await findings(t, [download(), run(`${commands.join('\n')}\nnpm ci`)]), []);
});

test(`${RULE} accepts the new commands in a guarded job`, async (t) => {
  const commands = [EXTRA_ARCHIVES[0][0], ...EXTRA_FILES.map(([script]) => script), ...EXTRA_BUILDS.map(([script]) => script)];
  const job = "if: github.event.workflow_run.event == 'push'";
  assert.deepEqual(await findings(t, [download(), run(commands.join('\n'))], { job }), []);
});
