import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatPrompt, reset } from './tasks.js';
import { startAppServer } from './webapp.js';
import { createBrowserSession } from './runner.js';
import { generateWithOllama } from './ollama.js';
import { VERIFIER_VERSION, verifyRollout } from './verifier.js';

const DATA_DIR = path.resolve('data');

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(tok);
    }
  }
  return args;
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJsonl(filePath, records) {
  ensureDir(path.dirname(filePath));
  const content = records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : '');
  fs.writeFileSync(filePath, content, 'utf8');
}

function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  return raw.split(/\r?\n/).map((line) => JSON.parse(line));
}

export function summarizeRecords(records) {
  const total_runs = records.length;
  let pass_count = 0;
  let fail_count = 0;
  let error_count = 0;
  const fail_reasons = {};
  const error_reasons = {};
  const bySeed = new Map();
  const uniquePassKeys = new Set();
  const latencies = [];

  for (const r of records) {
    const v = r.verification;
    if (typeof r.latency_ms === 'number') latencies.push(r.latency_ms);

    if (!bySeed.has(r.seed)) {
      bySeed.set(r.seed, { pass: 0, fail: 0, error: 0, passRecords: [], failRecords: [] });
    }
    const bucket = bySeed.get(r.seed);

    if (v.status === 'PASS') {
      pass_count += 1;
      bucket.pass += 1;
      bucket.passRecords.push(r);
      const cartKey = `${r.seed}::${(v.canonical_cart || []).join(',')}`;
      uniquePassKeys.add(cartKey);
    } else if (v.status === 'FAIL') {
      fail_count += 1;
      bucket.fail += 1;
      bucket.failRecords.push(r);
      for (const reason of v.reasons || []) {
        fail_reasons[reason] = (fail_reasons[reason] || 0) + 1;
      }
    } else {
      error_count += 1;
      bucket.error += 1;
      for (const reason of v.reasons || []) {
        error_reasons[reason] = (error_reasons[reason] || 0) + 1;
      }
    }
  }

  const graded_runs = pass_count + fail_count;
  const pass_rate_over_graded = graded_runs > 0 ? Number((pass_count / graded_runs).toFixed(4)) : null;
  const pass_rate_over_total = total_runs > 0 ? Number((pass_count / total_runs).toFixed(4)) : null;

  let tasks_with_at_least_one_pass = 0;
  let tasks_mixed_pass_and_fail = 0;
  let tasks_all_pass = 0;
  let tasks_all_fail = 0;

  for (const bucket of bySeed.values()) {
    const g = bucket.pass + bucket.fail;
    if (bucket.pass > 0) tasks_with_at_least_one_pass += 1;
    if (bucket.pass > 0 && bucket.fail > 0) tasks_mixed_pass_and_fail += 1;
    if (g > 0 && bucket.pass === g) tasks_all_pass += 1;
    if (g > 0 && bucket.fail === g) tasks_all_fail += 1;
  }

  latencies.sort((a, b) => a - b);
  const avg_latency_ms = latencies.length
    ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
    : null;
  const p50_latency_ms = latencies.length ? latencies[Math.floor(latencies.length / 2)] : null;

  const recordVerifierVersions = [
    ...new Set(records.map((r) => r.verification?.verifier_version).filter(Boolean)),
  ];
  const reportedVerifierVersion =
    recordVerifierVersions.length === 1
      ? recordVerifierVersions[0]
      : recordVerifierVersions.length > 1
        ? recordVerifierVersions
        : VERIFIER_VERSION;

  return {
    verifier_version: reportedVerifierVersion,
    num_tasks: bySeed.size,
    total_runs,
    graded_runs,
    pass_count,
    fail_count,
    error_count,
    pass_rate_over_graded,
    pass_rate_over_total,
    unique_pass_carts: uniquePassKeys.size,
    tasks_with_at_least_one_pass,
    tasks_mixed_pass_and_fail,
    tasks_all_pass,
    tasks_all_fail,
    fail_reasons,
    error_reasons,
    avg_latency_ms,
    p50_latency_ms,
  };
}

function exportDatasets(records, split, targetDir = DATA_DIR) {
  const passRecords = [];
  const passDeduped = [];
  const seenPassKeys = new Set();
  const failRecords = [];
  const bySeed = new Map();

  for (const r of records) {
    if (!bySeed.has(r.seed)) bySeed.set(r.seed, { pass: [], fail: [] });
    if (r.verification.status === 'PASS') {
      const sample = {
        run_id: r.run_id,
        split,
        seed: r.seed,
        difficulty: r.difficulty,
        model: r.model,
        prompt: r.prompt,
        completion: r.raw_output,
        canonical_cart: r.verification.canonical_cart,
        computed_total: r.verification.computed_total,
        budget: r.verification.budget,
        execution_trace: r.execution_trace,
      };
      passRecords.push(sample);
      bySeed.get(r.seed).pass.push(sample);

      const key = `${r.seed}::${(r.verification.canonical_cart || []).join(',')}`;
      if (!seenPassKeys.has(key)) {
        seenPassKeys.add(key);
        passDeduped.push(sample);
      }
    } else if (r.verification.status === 'FAIL') {
      const rejected = {
        run_id: r.run_id,
        split,
        seed: r.seed,
        difficulty: r.difficulty,
        model: r.model,
        prompt: r.prompt,
        completion: r.raw_output,
        reasons: r.verification.reasons,
        computed_total: r.verification.computed_total,
        budget: r.verification.budget,
        execution_trace: r.execution_trace,
      };
      failRecords.push(rejected);
      bySeed.get(r.seed).fail.push(rejected);
    }
  }

  const dpoPairs = [];
  for (const [seed, group] of bySeed.entries()) {
    if (group.pass.length > 0 && group.fail.length > 0) {
      dpoPairs.push({
        seed,
        difficulty: group.pass[0].difficulty,
        prompt: group.pass[0].prompt,
        chosen_run_id: group.pass[0].run_id,
        chosen: group.pass[0].completion,
        chosen_cart: group.pass[0].canonical_cart,
        rejected_run_id: group.fail[0].run_id,
        rejected: group.fail[0].completion,
        rejected_reasons: group.fail[0].reasons,
      });
    }
  }

  const prefix = split === 'batch' ? 'dataset' : `${split}_dataset`;
  writeJsonl(path.join(targetDir, `${prefix}_pass.jsonl`), passRecords);
  writeJsonl(path.join(targetDir, `${prefix}_pass_deduped.jsonl`), passDeduped);
  writeJsonl(path.join(targetDir, `${prefix}_fail.jsonl`), failRecords);
  writeJsonl(path.join(targetDir, `${prefix}_dpo_pairs.jsonl`), dpoPairs);

  return {
    pass_exported: passRecords.length,
    pass_deduped_exported: passDeduped.length,
    fail_exported: failRecords.length,
    dpo_pairs_exported: dpoPairs.length,
  };
}

async function runRollouts({
  split,
  model,
  difficulty,
  startSeed,
  numTasks,
  rolloutsPerTask,
  temperature,
  topP,
  numPredict,
  timeoutMs,
  outFile,
}) {
  const server = await startAppServer();
  const browser = await createBrowserSession();
  const records = [];

  console.log(
    `[${split}] model=${model} difficulty=${difficulty} seeds=${startSeed}..${startSeed + numTasks - 1} k=${rolloutsPerTask} temp=${temperature} browser=${browser.executablePath}`
  );

  try {
    for (let t = 0; t < numTasks; t++) {
      const seed = startSeed + t;
      const task = reset(seed, { difficulty });
      const prompt = formatPrompt(task);

      for (let k = 0; k < rolloutsPerTask; k++) {
        const runId = `${split}-s${seed}-k${k}`;
        const genSeed = seed * 1000 + k * 37 + 19;

        const gen = await generateWithOllama({
          model,
          prompt,
          temperature,
          topP,
          seed: genSeed,
          numPredict,
          timeoutMs,
        });

        let execResult = {
          parsed_ids: null,
          execution_trace: [],
          submitted_payload: null,
          ui_observed: null,
          runner_error: null,
        };

        if (!gen.model_error) {
          execResult = await browser.executePlan({
            baseUrl: server.baseUrl,
            task,
            runId,
            rawOutput: gen.raw_output,
          });
        }

        const record = {
          run_id: runId,
          split,
          timestamp: new Date().toISOString(),
          seed,
          difficulty,
          model,
          generation_config: {
            temperature,
            top_p: topP,
            num_predict: numPredict,
            seed: genSeed,
          },
          prompt,
          raw_output: gen.raw_output,
          model_error: gen.model_error,
          latency_ms: gen.latency_ms,
          ollama_meta: gen.ollama_meta,
          parsed_ids: execResult.parsed_ids,
          execution_trace: execResult.execution_trace,
          submitted_payload: execResult.submitted_payload,
          ui_observed: execResult.ui_observed,
          runner_error: execResult.runner_error,
        };

        record.verification = verifyRollout(task, record);
        records.push(record);

        // Persist incrementally after each rollout so partial progress is never lost.
        writeJsonl(outFile, records);

        console.log(
          `  ${runId}: ${record.verification.status} reasons=${JSON.stringify(record.verification.reasons)} latency=${record.latency_ms}ms raw=${JSON.stringify((record.raw_output || '').slice(0, 60))}`
        );
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  const summary = {
    split,
    model,
    difficulty,
    seed_range: [startSeed, startSeed + numTasks - 1],
    rollouts_per_task: rolloutsPerTask,
    temperature,
    top_p: topP,
    generated_at: new Date().toISOString(),
    ...summarizeRecords(records),
  };

  if (split === 'batch' || split === 'pilot') {
    const outDir = path.dirname(outFile);
    summary.exports = exportDatasets(records, split, outDir);
    const summaryPath = path.join(outDir, split === 'batch' ? 'summary.json' : `${split}_summary.json`);
    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  }

  console.log('\nSummary:\n' + JSON.stringify(summary, null, 2));
  return summary;
}

export function reverifyRecords(records) {
  let matchedPrevious = 0;
  const updated = records.map((r) => {
    const task = reset(r.seed, { difficulty: r.difficulty });
    const expectedPrompt = formatPrompt(task);
    if (r.prompt !== expectedPrompt) {
      const err = new Error(
        `TASK_SPEC_MISMATCH: record ${r.run_id} (seed=${r.seed}, difficulty=${r.difficulty}) prompt does not match current reset(seed) generator. Refusing to re-verify historical or mismatched log.`
      );
      err.code = 'TASK_SPEC_MISMATCH';
      throw err;
    }
    const verification = verifyRollout(task, r);
    const prev = r.verification;
    if (
      prev &&
      prev.status === verification.status &&
      JSON.stringify(prev.reasons || []) === JSON.stringify(verification.reasons || [])
    ) {
      matchedPrevious += 1;
    }
    return {
      ...r,
      verification,
    };
  });
  return {
    updated,
    matched_previous_verdicts: matchedPrevious,
    total_records: updated.length,
  };
}

function reverifyFile(rawPath, split) {
  const records = readJsonl(rawPath);
  if (records.length === 0) {
    throw new Error(`No records found in ${rawPath}`);
  }
  const { updated, matched_previous_verdicts, total_records } = reverifyRecords(records);

  // Never overwrite the original raw log; write re-verified records to a separate file.
  const outReverifiedPath = path.join(DATA_DIR, `${split}_reverified.jsonl`);
  writeJsonl(outReverifiedPath, updated);

  const exportsInfo = exportDatasets(updated, split);
  const seeds = [...new Set(updated.map((r) => r.seed))].sort((a, b) => a - b);
  const perTaskCounts = new Map();
  for (const r of updated) {
    perTaskCounts.set(r.seed, (perTaskCounts.get(r.seed) || 0) + 1);
  }
  const uniqueCounts = [...new Set(perTaskCounts.values())];
  const genCfg = updated[0].generation_config || {};
  const summary = {
    split,
    reverified_at: new Date().toISOString(),
    source_file: path.relative(process.cwd(), rawPath).replaceAll('\\', '/'),
    reverified_file: path.relative(process.cwd(), outReverifiedPath).replaceAll('\\', '/'),
    matched_previous_verdicts: `${matched_previous_verdicts}/${total_records}`,
    model: updated[0].model,
    difficulty: updated[0].difficulty,
    seed_range: [seeds[0], seeds[seeds.length - 1]],
    rollouts_per_task: uniqueCounts.length === 1 ? uniqueCounts[0] : uniqueCounts,
    temperature: genCfg.temperature ?? null,
    top_p: genCfg.top_p ?? null,
    ...summarizeRecords(updated),
    exports: exportsInfo,
  };
  const summaryPath = path.join(DATA_DIR, split === 'batch' ? 'summary.json' : `${split}_reverify_summary.json`);
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || 'report';
  const model = args.model || 'qwen2.5:3b';
  const difficulty = args.difficulty || 'standard';
  const temperature = args.temperature !== undefined ? Number(args.temperature) : 1.05;
  const topP = args.topP !== undefined ? Number(args.topP) : 0.95;
  const numPredict = args.numPredict !== undefined ? Number(args.numPredict) : 128;
  const timeoutMs = args.timeoutMs !== undefined ? Number(args.timeoutMs) : 90000;

  if (cmd === 'smoke') {
    await runRollouts({
      split: 'smoke',
      model,
      difficulty,
      startSeed: Number(args.startSeed ?? 0),
      numTasks: 1,
      rolloutsPerTask: 1,
      temperature,
      topP,
      numPredict,
      timeoutMs,
      outFile: path.join(DATA_DIR, 'smoke_raw.jsonl'),
    });
    return;
  }

  if (cmd === 'pilot') {
    await runRollouts({
      split: 'pilot',
      model,
      difficulty,
      startSeed: Number(args.startSeed ?? 100),
      numTasks: Number(args.tasks ?? 4),
      rolloutsPerTask: Number(args.k ?? 3),
      temperature,
      topP,
      numPredict,
      timeoutMs,
      outFile: path.join(DATA_DIR, 'pilot_raw.jsonl'),
    });
    return;
  }

  if (cmd === 'batch') {
    let outDir = args.outDir ? path.resolve(args.outDir) : DATA_DIR;
    const defaultRaw = path.join(DATA_DIR, 'batch_raw.jsonl');
    if (!args.outDir && !args.overwrite && fs.existsSync(defaultRaw)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      outDir = path.join(DATA_DIR, `rerun_${stamp}`);
      console.log(
        `[batch] Preserving existing data/batch_raw.jsonl; writing new run to ${path.relative(process.cwd(), outDir)} (pass --overwrite to replace).`
      );
    }
    await runRollouts({
      split: 'batch',
      model,
      difficulty,
      startSeed: Number(args.startSeed ?? 0),
      numTasks: Number(args.tasks ?? 30),
      rolloutsPerTask: Number(args.k ?? 6),
      temperature,
      topP,
      numPredict,
      timeoutMs,
      outFile: path.join(outDir, 'batch_raw.jsonl'),
    });
    return;
  }

  if (cmd === 'reverify') {
    const split = args.split || 'batch';
    const rawPath = path.resolve(args.file || path.join(DATA_DIR, `${split}_raw.jsonl`));
    reverifyFile(rawPath, split);
    return;
  }

  if (cmd === 'report') {
    const split = args.split || 'batch';
    const reverifiedDefault = path.join(DATA_DIR, `${split}_reverified.jsonl`);
    const rawDefault = path.join(DATA_DIR, `${split}_raw.jsonl`);
    const targetPath = path.resolve(
      args.file || (fs.existsSync(reverifiedDefault) ? reverifiedDefault : rawDefault)
    );
    const records = readJsonl(targetPath);
    console.log(
      JSON.stringify(
        {
          source_file: path.relative(process.cwd(), targetPath).replaceAll('\\', '/'),
          ...summarizeRecords(records),
        },
        null,
        2
      )
    );
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
