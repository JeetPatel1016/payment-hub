import { SystemStatus } from './SystemStatus';

export function App() {
  return (
    <main className="page">
      <header>
        <h1>Payment Hub</h1>
        <p className="muted">Unreliable webhooks in, exactly-once updates out.</p>
      </header>
      <SystemStatus />
    </main>
  );
}
