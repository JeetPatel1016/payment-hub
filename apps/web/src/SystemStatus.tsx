import { useQuery } from '@tanstack/react-query';
import { fetchReadiness } from './api';

export function SystemStatus() {
  const { data, error, isPending } = useQuery({
    queryKey: ['health', 'ready'],
    queryFn: fetchReadiness,
    refetchInterval: 5_000,
    retry: false,
  });

  return (
    <section aria-labelledby="status-heading" className="card">
      <h2 id="status-heading">System status</h2>
      {isPending && <p className="muted">Checking…</p>}
      {error && (
        <p role="alert" className="status status-down">
          {error.message}
        </p>
      )}
      {data && (
        <ul className="components">
          <li>
            <span>api</span>
            <StatusBadge up={data.status === 'ok'} />
          </li>
          {Object.entries(data.details).map(([name, component]) => (
            <li key={name}>
              <span>{name}</span>
              <StatusBadge up={component.status === 'up'} detail={component.message} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StatusBadge({ up, detail }: { up: boolean; detail?: string }) {
  return (
    <span className={`status ${up ? 'status-up' : 'status-down'}`} title={detail}>
      {up ? 'up' : 'down'}
    </span>
  );
}
