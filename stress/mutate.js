// Mutation testing: break server.js one operator at a time; the tests should fail each time
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const root = path.join(__dirname, '..'), src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const SWAP = { '===':'!==', '!==':'===', '&&':'||', '||':'&&', '>=':'>', '<=':'<', ' > ':' >= ', ' < ':' <= ', 'true':'false', 'false':'true' };
const mutants = [...src.matchAll(/===|!==|&&|\|\||>=|<=| > | < |\btrue\b|\bfalse\b/g)];
const FROM = +process.env.FROM || 0, TO = Math.min(+process.env.TO || mutants.length, mutants.length);
let next = FROM, killed = 0; const lived = [];
async function worker() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mut-'));
  fs.cpSync(path.join(root, 'test'), path.join(dir, 'test'), { recursive:true });
  fs.cpSync(path.join(root, 'public'), path.join(dir, 'public'), { recursive:true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
  while (next < TO) {
    const m = mutants[next++];
    fs.writeFileSync(path.join(dir, 'server.js'), src.slice(0, m.index) + SWAP[m[0]] + src.slice(m.index + m[0].length));
    let ok = true;
    for (const n of fs.readdirSync(path.join(dir, 'test'))) // one process per file and no pipes, so hung mutants die cleanly
      ok = ok && await new Promise(done => spawn(process.execPath, ['--test-force-exit', 'test/' + n], { cwd:dir, stdio:'ignore', timeout:8000, killSignal:'SIGKILL' }).on('close', c => done(c === 0)));
    if (!ok) killed++;
    else { const line = src.slice(0, m.index).split('\n').length; lived.push(`line ${line} [${m[0].trim()}] ${src.split('\n')[line - 1].trim().slice(0, 70)}`); }
  }
  fs.rmSync(dir, { recursive:true });
}
Promise.all(Array.from({ length:2 }, worker)).then(() => {
  console.log(`Mutation score: ${killed}/${TO - FROM} killed, mutants ${FROM}-${TO} of ${mutants.length}`);
  fs.writeFileSync(path.join(__dirname, `survivors-${FROM}.txt`), lived.join('\n'));
});
