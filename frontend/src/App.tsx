import Explorer from "./components/Explorer";
import Editor from "./components/Editor";
import AgentPanel from "./components/AgentPanel";
import TerminalPanel from "./components/TerminalPanel";
import "./App.css";

// Three-panel layout: explorer | editor | agent, with a terminal below the editor.
export default function App() {
  return (
    <div className="app">
      <header className="toolbar">DevPilot AI IDE</header>
      <aside className="explorer"><Explorer /></aside>
      <main className="editor"><Editor /></main>
      <aside className="agent"><AgentPanel /></aside>
      <section className="terminal"><TerminalPanel /></section>
      <footer className="status">No workspace open</footer>
    </div>
  );
}
