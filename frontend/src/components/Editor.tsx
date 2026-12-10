import MonacoEditor from "@monaco-editor/react";

// Monaco-based editor (FR-05). TODO: tabs, unsaved-change tracking, real files.
export default function Editor() {
  return (
    <MonacoEditor
      height="100%"
      theme="vs-dark"
      defaultLanguage="typescript"
      defaultValue="// Open a workspace to start (not implemented yet)"
    />
  );
}
