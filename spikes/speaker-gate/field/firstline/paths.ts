// Shared by the firstline scripts: arguments, where the field branch's files are, and the phone build's gate loaded
// from a path. Every path is taken from the command line or relative to this folder; outputs name files by their sha1,
// never by where they sit on a disk.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

export const sha = (file: string) => createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 12);

export interface Field {
  /** The rehearsal's clips (rehearse-open.ts reads the same folder). */
  fixtures: string;
  /** The Live rows (evidence/open-mic-live). */
  evidence: string;
  /** The phone build's loudGate.ts; its openMic.ts is the file beside it. */
  gate: string;
}

/**
 * --field <dir>: a checkout or a `git archive` of feat/field-open (e2e/fixtures/open, evidence/open-mic-live and
 * src/lib/voice); default the fast-hello worktree, four folders up from here. --gate <loudGate.ts>: default the one in
 * --field.
 */
export function field(here: string): Field {
  const dir = resolve(arg("--field") ?? join(here, "../../../../.claude/worktrees/fast-hello"));
  const gate = resolve(arg("--gate") ?? join(dir, "src/lib/voice/loudGate.ts"));
  return { fixtures: join(dir, "e2e/fixtures/open"), evidence: join(dir, "evidence/open-mic-live"), gate };
}

/** A gate build's module (loudGate.ts, or openMic.ts beside it). The scripts call it through the Gate interface. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const load = async (file: string): Promise<any> => import(pathToFileURL(file).href);
export const besideGate = (gate: string, name: string) => join(dirname(gate), name);

/** One rehearse-open.ts row: what these scripts read of it. */
export interface Row {
  condition: string;
  run: number;
  states: string[];
  customerFirstAt: number;
  hints?: number[];
}

export const readRows = (file: string): Row[] =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Row);

/** When a state first showed after `after` ms, from the row's "name@ms" list. NaN when it never did. */
export function at(states: string[], name: string, after = -Infinity): number {
  const s = states.find((x) => x.startsWith(name + "@") && Number(x.split("@")[1]) > after);
  return s ? Number(s.split("@")[1]) : NaN;
}
