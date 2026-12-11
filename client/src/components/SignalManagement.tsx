import SignalTable from './SignalTable';
import SignalDefinitions from './SignalDefinitions';
import { useProject } from '../contexts/ProjectContext';
import { useUrl } from '../workspace/location';

export default function SignalManagement() {
  const { currentProjectId } = useProject();
  const { params, change } = useUrl();
  const summary = params.get('section') === 'signals';
  return (
    <>
      <div className="page-heading">
        <h1>Сигналы</h1>
      </div>
      <section className="signal-management">
        <nav className="switcher" aria-label="Сигналы">
          <button aria-current={summary ? 'page' : undefined} onClick={() => change({ section: 'signals' })}>
            Сводка сигналов
          </button>
          <button
            aria-current={!summary ? 'page' : undefined}
            onClick={() => change({ section: 'definitions' })}
          >
            Типы сигналов
          </button>
        </nav>
        {summary ? (
          <SignalTable projectId={currentProjectId} />
        ) : (
          <SignalDefinitions projectId={currentProjectId} />
        )}
      </section>
    </>
  );
}
