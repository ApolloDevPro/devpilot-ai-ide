# Core IDE roadmap

The IDE will be completed as a useful local development environment before
model-backed AI features are treated as a release milestone. Existing model
integration work is preserved, but is deferred while the core IDE is built.

## Supported platforms

Windows and macOS are first-class targets. Core workflows must behave correctly
on both, including native folder/file dialogs, workspace paths, keyboard
shortcuts, terminal/task execution, and packaged installation. Platform-specific
builds and tests run on native Windows and macOS CI runners; a successful build
on one operating system does not establish support for the other.

## Order of work

1. **Workspace and editing** — desktop workbench, real files, safe saves,
   session restore, file watching, and workspace search. The editing foundation,
   workspace search, and session restore are implemented.
2. **Source control** — Git repository detection and status, diffs, staging,
   commit, and branch operations. Begin with a read-only status view.
3. **Terminal and tasks** — integrated cross-platform PTY terminal, process
   output and cancellation, plus explicit run/test tasks scoped to the open
   workspace. The interactive terminal is implemented with xterm.js and a
   native PTY backend, with multiple named sessions, detected shell profiles,
   restorable layouts, horizontal/vertical splits, cwd tracking, and command
   exit status/duration; task execution and cancellation are also available.
4. **Language services and debugging** — diagnostics, completions, navigation,
   and practical launch/debug configurations for supported languages.
5. **Settings and workflow polish** — user/project preferences, discoverable
   keyboard commands, and complete loading, empty, and error states.
6. **Packaging and hardening** — production sidecar packaging, reliability,
   security checks, and installation/release validation.
7. **AI last** — provider configuration and model connectivity, followed by
   streamed chat, cancellation, and then the approval-controlled agent tool
   workflow. The model must not be a prerequisite for ordinary IDE use.

## Core IDE acceptance

- Users can open a local project, edit and safely save files, search its
  contents, and restore their workspace.
- Git, terminal/tasks, language services, and debugging work without an AI
  provider configured.
- The desktop app builds and launches on both Windows and macOS, with native
  keyboard conventions and platform-specific packages.
- The app communicates errors and operation state clearly, and a packaged
  desktop build can be installed and launched without a development setup.
