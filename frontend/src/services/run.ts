// Native build/run orchestration. DevPilot does not bundle compilers: it
// detects what is installed on PATH and drives it. Any language that is not
// built in can be added through .devpilot/tasks.json.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { baseName, joinPath, parentDir } from "../utils/paths";
import { pathExists, readFile } from "./workspace";

export interface Toolchain {
  id: string;
  name: string;
  command: string;
  version: string | null;
  available: boolean;
}

export interface TaskStep {
  program: string;
  args?: string[];
}

export interface TaskDescriptor {
  label: string;
  language?: string;
  buildSteps?: TaskStep[];
  runSteps: TaskStep[];
  source: "file" | "custom";
  cwd?: string;
}

export interface TaskOutputPayload {
  taskId: string;
  stream: "stdout" | "stderr" | "system";
  text: string;
}

export interface TaskExitPayload {
  taskId: string;
  code: number | null;
  success: boolean;
  canceled: boolean;
}

export function detectToolchains(): Promise<Toolchain[]> {
  return invoke<Toolchain[]>("detect_toolchains");
}

export function runTask(
  taskId: string,
  label: string,
  cwd: string,
  steps: TaskStep[]
): Promise<void> {
  return invoke<void>("run_task", { taskId, label, cwd, steps });
}

export function cancelTask(taskId: string): Promise<void> {
  return invoke<void>("cancel_task", { taskId });
}

export function onTaskOutput(
  handler: (payload: TaskOutputPayload) => void
): Promise<() => void> {
  return listen<TaskOutputPayload>("task://output", (event) => handler(event.payload));
}

export function onTaskExit(
  handler: (payload: TaskExitPayload) => void
): Promise<() => void> {
  return listen<TaskExitPayload>("task://exit", (event) => handler(event.payload));
}

export function summarizeSteps(steps: TaskStep[] | undefined): string {
  if (!steps || steps.length === 0) return "";
  return steps
    .map((step) => [step.program, ...(step.args ?? [])].join(" "))
    .join("  &&  ");
}

export function resolveTaskSteps(
  steps: TaskStep[],
  workspaceRoot: string,
  activePath: string | null
): TaskStep[] {
  const replace = (value: string) =>
    value
      .replace(/\$\{workspace\}/g, workspaceRoot)
      .replace(/\$\{fileDir\}/g, activePath ? parentDir(activePath) : workspaceRoot)
      .replace(/\$\{file\}/g, activePath ?? "");
  return steps.map((step) => ({
    program: replace(step.program),
    args: (step.args ?? []).map(replace),
  }));
}

const OUTPUT_BINARY = "{tmp}/devpilot-app{exe}";

// Builds compile/run commands for the active file. Returns null when no
// installed toolchain can handle the extension (custom tasks fill the gap).
export function planForFile(
  filePath: string,
  toolchains: Toolchain[]
): TaskDescriptor | null {
  const available = new Set(toolchains.filter((tool) => tool.available).map((tool) => tool.id));
  const has = (id: string) => available.has(id);
  const pick = (...ids: string[]) => ids.find(has) ?? null;

  const name = baseName(filePath);
  const dot = name.lastIndexOf(".");
  const extension = dot >= 0 ? name.slice(dot).toLowerCase() : "";
  const file = filePath;

  const plan = (
    label: string,
    language: string,
    buildSteps: TaskStep[] | undefined,
    runSteps: TaskStep[]
  ): TaskDescriptor => ({ label: `${label}: ${name}`, language, buildSteps, runSteps, source: "file" });

  switch (extension) {
    case ".py":
    case ".pyw": {
      const python = pick("python", "python3");
      if (!python) return null;
      return plan("Python", "Python", [{ program: python, args: ["-m", "py_compile", file] }], [
        { program: python, args: [file] },
      ]);
    }
    case ".js":
    case ".mjs":
    case ".cjs": {
      const runtime = pick("node", "bun", "deno");
      if (!runtime) return null;
      const build =
        runtime === "node" ? [{ program: "node", args: ["--check", file] }] : undefined;
      const run =
        runtime === "deno"
          ? [{ program: "deno", args: ["run", "-A", file] }]
          : runtime === "bun"
            ? [{ program: "bun", args: [file] }]
            : [{ program: "node", args: [file] }];
      return plan("JavaScript", "JavaScript", build, run);
    }
    case ".ts":
    case ".mts":
    case ".cts":
    case ".tsx":
    case ".jsx": {
      const runtime = pick("tsx", "ts-node", "bun", "deno");
      if (!runtime) return null;
      const build = has("tsc")
        ? [{ program: "tsc", args: ["--noEmit", "--pretty", "false", file] }]
        : undefined;
      const run =
        runtime === "tsx"
          ? [{ program: "tsx", args: [file] }]
          : runtime === "ts-node"
            ? [{ program: "ts-node", args: [file] }]
            : runtime === "bun"
              ? [{ program: "bun", args: [file] }]
              : [{ program: "deno", args: ["run", "-A", file] }];
      return plan("TypeScript", "TypeScript", build, run);
    }
    case ".rs": {
      if (!has("rustc")) return null;
      return plan(
        "Rust",
        "Rust",
        [{ program: "rustc", args: ["--edition", "2021", file, "-o", OUTPUT_BINARY] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".c": {
      const compiler = pick("gcc", "clang");
      if (!compiler) return null;
      return plan(
        "C",
        "C",
        [{ program: compiler, args: [file, "-O2", "-o", OUTPUT_BINARY] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".cpp":
    case ".cc":
    case ".cxx":
    case ".c++": {
      const compiler = pick("g++", "clang++", "clang", "gcc");
      if (!compiler) return null;
      return plan(
        "C++",
        "C++",
        [{ program: compiler, args: [file, "-O2", "-o", OUTPUT_BINARY] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".go": {
      if (!has("go")) return null;
      return plan(
        "Go",
        "Go",
        [{ program: "go", args: ["build", "-o", OUTPUT_BINARY, file] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".java": {
      if (!has("javac") || !has("java")) return null;
      const className = name.replace(/\.java$/i, "");
      return plan(
        "Java",
        "Java",
        [{ program: "javac", args: ["-d", "{tmp}", file] }],
        [{ program: "java", args: ["-cp", "{tmp}", className] }]
      );
    }
    case ".kt":
      if (!has("kotlinc") || !has("java")) return null;
      return plan(
        "Kotlin",
        "Kotlin",
        [{ program: "kotlinc", args: [file, "-include-runtime", "-d", "{tmp}/devpilot-app.jar"] }],
        [{ program: "java", args: ["-jar", "{tmp}/devpilot-app.jar"] }]
      );
    case ".kts":
      if (!has("kotlinc")) return null;
      return plan("Kotlin Script", "Kotlin", undefined, [
        { program: "kotlinc", args: ["-script", file] },
      ]);
    case ".rb": {
      if (!has("ruby")) return null;
      return plan("Ruby", "Ruby", [{ program: "ruby", args: ["-c", file] }], [
        { program: "ruby", args: [file] },
      ]);
    }
    case ".php": {
      if (!has("php")) return null;
      return plan("PHP", "PHP", [{ program: "php", args: ["-l", file] }], [
        { program: "php", args: [file] },
      ]);
    }
    case ".pl":
    case ".pm": {
      if (!has("perl")) return null;
      return plan("Perl", "Perl", [{ program: "perl", args: ["-c", file] }], [
        { program: "perl", args: [file] },
      ]);
    }
    case ".lua": {
      if (!has("lua")) return null;
      return plan("Lua", "Lua", undefined, [{ program: "lua", args: [file] }]);
    }
    case ".r": {
      if (!has("Rscript")) return null;
      return plan("R", "R", undefined, [{ program: "Rscript", args: [file] }]);
    }
    case ".sh": {
      if (!has("bash")) return null;
      return plan("Shell", "Shell", [{ program: "bash", args: ["-n", file] }], [
        { program: "bash", args: [file] },
      ]);
    }
    case ".ps1": {
      if (!has("powershell")) return null;
      return plan("PowerShell", "PowerShell", undefined, [
        { program: "powershell", args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file] },
      ]);
    }
    case ".dart": {
      if (!has("dart")) return null;
      return plan("Dart", "Dart", undefined, [{ program: "dart", args: ["run", file] }]);
    }
    case ".swift": {
      if (!has("swiftc")) return null;
      return plan(
        "Swift",
        "Swift",
        [{ program: "swiftc", args: [file, "-o", OUTPUT_BINARY] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".ex":
    case ".exs": {
      if (!has("elixir")) return null;
      return plan("Elixir", "Elixir", undefined, [{ program: "elixir", args: [file] }]);
    }
    case ".hs": {
      if (has("runghc")) {
        return plan("Haskell", "Haskell", undefined, [{ program: "runghc", args: [file] }]);
      }
      if (!has("ghc")) return null;
      return plan(
        "Haskell",
        "Haskell",
        [{ program: "ghc", args: ["-o", OUTPUT_BINARY, file] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".jl": {
      if (!has("julia")) return null;
      return plan("Julia", "Julia", undefined, [{ program: "julia", args: [file] }]);
    }
    case ".zig": {
      if (!has("zig")) return null;
      return plan(
        "Zig",
        "Zig",
        [{ program: "zig", args: ["build-exe", file, `-femit-bin=${OUTPUT_BINARY}`] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".nim": {
      if (!has("nim")) return null;
      return plan(
        "Nim",
        "Nim",
        [{ program: "nim", args: ["c", `-o:${OUTPUT_BINARY}`, file] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".cr": {
      if (!has("crystal")) return null;
      return plan(
        "Crystal",
        "Crystal",
        [{ program: "crystal", args: ["build", file, "-o", OUTPUT_BINARY] }],
        [{ program: OUTPUT_BINARY }]
      );
    }
    case ".scala":
    case ".sc": {
      if (!has("scala")) return null;
      return plan("Scala", "Scala", undefined, [{ program: "scala", args: [file] }]);
    }
    case ".groovy": {
      if (!has("groovy")) return null;
      return plan("Groovy", "Groovy", undefined, [{ program: "groovy", args: [file] }]);
    }
    case ".ml": {
      if (!has("ocaml")) return null;
      return plan("OCaml", "OCaml", undefined, [{ program: "ocaml", args: [file] }]);
    }
    case ".rkt": {
      if (!has("racket")) return null;
      return plan("Racket", "Racket", undefined, [{ program: "racket", args: [file] }]);
    }
    case ".tcl": {
      if (!has("tclsh")) return null;
      return plan("Tcl", "Tcl", undefined, [{ program: "tclsh", args: [file] }]);
    }
    case ".awk": {
      if (!has("awk")) return null;
      return plan("AWK", "AWK", undefined, [{ program: "awk", args: ["-f", file] }]);
    }
    case ".d": {
      const compiler = pick("dmd", "ldc2");
      if (!compiler) return null;
      return plan("D", "D", undefined, [{ program: compiler, args: ["-run", file] }]);
    }
    case ".fsx": {
      if (!has("dotnet")) return null;
      return plan("F# Script", "F#", undefined, [{ program: "dotnet", args: ["fsi", file] }]);
    }
    case ".csx": {
      if (!has("dotnet-script")) return null;
      return plan("C# Script", "C#", undefined, [{ program: "dotnet-script", args: [file] }]);
    }
    case ".bat":
    case ".cmd": {
      if (!has("cmd")) return null;
      return plan("Batch", "Batch", undefined, [{ program: "cmd", args: ["/c", file] }]);
    }
    default:
      return null;
  }
}

interface RawCustomTask {
  label?: unknown;
  command?: unknown;
  args?: unknown;
  cwd?: unknown;
}

const isAbsolutePath = (value: string) => /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("/");

// Reads .devpilot/tasks.json, the escape hatch for languages without a
// built-in plan. Supports either a bare array or { "tasks": [...] }.
export async function loadCustomTasks(
  workspaceRoot: string
): Promise<{ tasks: TaskDescriptor[]; error: string | null }> {
  const tasksPath = joinPath(joinPath(workspaceRoot, ".devpilot"), "tasks.json");
  try {
    if (!(await pathExists(tasksPath))) {
      return { tasks: [], error: null };
    }
    const data = await readFile(tasksPath);
    const parsed: unknown = JSON.parse(data.content);
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed as { tasks?: unknown } | null)?.tasks;
    if (!Array.isArray(list)) {
      return {
        tasks: [],
        error: 'tasks.json must be an array or an object with a "tasks" array.',
      };
    }
    const tasks: TaskDescriptor[] = [];
    for (const entry of list) {
      const raw = entry as RawCustomTask;
      if (typeof raw.command !== "string" || !raw.command.trim()) continue;
      const command = raw.command.trim();
      const args = Array.isArray(raw.args)
        ? raw.args.filter((arg): arg is string => typeof arg === "string")
        : [];
      const label =
        typeof raw.label === "string" && raw.label.trim()
          ? raw.label.trim()
          : `${command} ${args.join(" ")}`.trim();
      const relativeCwd =
        typeof raw.cwd === "string" && raw.cwd.trim() ? raw.cwd.trim() : "";
      const cwd = relativeCwd
        ? isAbsolutePath(relativeCwd)
          ? relativeCwd
          : joinPath(workspaceRoot, relativeCwd)
        : workspaceRoot;
      tasks.push({
        label,
        runSteps: [{ program: command, args }],
        source: "custom",
        cwd,
      });
    }
    return { tasks, error: null };
  } catch (error) {
    return { tasks: [], error: `Could not load .devpilot/tasks.json: ${String(error)}` };
  }
}
