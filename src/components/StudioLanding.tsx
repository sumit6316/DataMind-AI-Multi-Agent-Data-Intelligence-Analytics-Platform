import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  Hand,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { BunnyMascot } from '../mascot/BunnyMascot';
import type { MascotFinish } from '../mascot/materials';
import './studio-landing.css';

const ProductWebsite = lazy(() =>
  import('./PublicWebsite').then((m) => ({ default: m.PublicWebsite })),
);
type PublicActions = {
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onEnterDemo: () => Promise<void>;
  demoLoading: boolean;
};
const finishes: { id: MascotFinish; label: string }[] = [
  { id: 'lilac', label: 'Lilac' },
  { id: 'opal', label: 'Opal' },
  { id: 'ink', label: 'Ink' },
];
function locationState() {
  return location.hash === '#/about-datamind'
    ? 'product'
    : location.hash === '#/welcome'
      ? 'welcome'
      : 'entrance';
}

export function StudioLanding(actions: PublicActions) {
  const [page, setPage] = useState(locationState);
  const [finish, setFinish] = useState<MascotFinish>('lilac');
  const [motionPref, setMotionPref] = useState<'system' | 'paused'>(() =>
    localStorage.getItem('dm.studio.pause') === '1' ? 'paused' : 'system',
  );
  const [systemReduce, setSystemReduce] = useState(
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opened = page === 'welcome';
  const reduced = systemReduce || motionPref === 'paused';
  useEffect(() => {
    const listen = () => {
      setPage(locationState());
    };
    window.addEventListener('hashchange', listen);
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setSystemReduce(query.matches);
    query.addEventListener('change', change);
    return () => {
      window.removeEventListener('hashchange', listen);
      query.removeEventListener('change', change);
    };
  }, []);
  const visit = (to: 'welcome' | 'entrance' | 'product') => {
    const dest =
      to === 'product'
        ? '#/about-datamind'
        : to === 'welcome'
          ? '#/welcome'
          : location.pathname + location.search;
    history.pushState(null, '', dest);
    setPage(to);
    window.scrollTo({ top: 0, behavior: 'instant' });
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };
  function toggleMotion() {
    const next = motionPref === 'paused' ? 'system' : 'paused';
    localStorage.setItem('dm.studio.pause', next === 'paused' ? '1' : '0');
    setMotionPref(next);
  }
  useEffect(() => {
    document.title =
      page === 'product'
        ? 'DataMind | Analyst workspace'
        : opened
          ? 'Welcome to DataMind'
          : 'DataMind Studio | Meet Pip';
  }, [page, opened]);
  if (page === 'product')
    return (
      <Suspense fallback={<main className="session-loading">Opening DataMind…</main>}>
        <ProductWebsite {...actions} />
        <button type="button" className="studio-return" onClick={() => visit('entrance')}>
          <RotateCcw size={14} /> Back to Pip
        </button>
      </Suspense>
    );
  return (
    <div
      className="pip-site"
      ref={root}
      data-opened={opened}
      data-finish={finish}
      data-paused={reduced}
    >
      <header className="pip-header">
        <a
          href="#/"
          className="pip-wordmark"
          aria-label="DataMind Studio entrance"
          onClick={(e) => {
            e.preventDefault();
            visit('entrance');
          }}
        >
          <AudioLines aria-hidden="true" size={27} strokeWidth={2.8} />
          <strong>DataMind</strong>
          <span>Studio</span>
        </a>
        <nav aria-label="Studio navigation">
          <a
            className="pip-product"
            href="#/about-datamind"
            onClick={(e) => {
              e.preventDefault();
              visit('product');
            }}
          >
            About<span> DataMind</span>
          </a>
          <button
            className="pip-motion"
            type="button"
            onClick={toggleMotion}
            disabled={systemReduce}
            aria-pressed={reduced}
            aria-label={
              systemReduce
                ? 'Motion paused by system preference'
                : reduced
                  ? 'Resume motion'
                  : 'Pause motion'
            }
            title={
              systemReduce
                ? 'Motion paused by system preference'
                : reduced
                  ? 'Resume motion'
                  : 'Pause motion'
            }
          >
            {reduced ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <button type="button" className="pip-signin" onClick={() => actions.onOpenAuth('login')}>
            Sign in <ArrowUpRight size={15} />
          </button>
        </nav>
      </header>
      <main>
        <div className="pip-room">
          <section className="pip-copy" aria-labelledby="pip-heading">
            <div key={page} className="pip-intro">
              <h1
                id="pip-heading"
                ref={heading}
                tabIndex={-1}
                aria-label={opened ? 'Hello, I’m Pip.' : 'Knock, knock.'}
              >
                {opened ? 'Hello,' : 'Knock,'}
                <br />
                <em>
                  {opened ? 'I’m Pip' : 'knock'}
                  <span>.</span>
                </em>
              </h1>
              <p>
                {opened
                  ? 'Welcome to DataMind. I’ll keep you company while you explore your data.'
                  : 'A little door to your analyst workspace. Pip is here to show you in.'}
              </p>
              {opened ? (
                <a
                  className="pip-primary"
                  href="#studio-start"
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById('studio-start')?.focus({ preventScroll: true });
                    document
                      .getElementById('studio-start')
                      ?.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth' });
                  }}
                >
                  Enter the workspace <ArrowDown size={19} />
                </a>
              ) : (
                <button type="button" className="pip-primary" onClick={() => visit('welcome')}>
                  Open the door <ArrowRight size={19} />
                </button>
              )}
            </div>
          </section>
          <div className="pip-exhibit">
            <div className="pip-stage">
              <BunnyMascot
                opened={opened}
                finish={finish}
                trackingRoot={root}
                reducedMotion={reduced}
                onDoorOpen={() => visit('welcome')}
              />
            </div>
          </div>
          <div className="pip-instructions" aria-label="Mascot interactions">
            <span>
              <MousePointer2 size={15} /> Move to look
            </span>
            <span>
              <Hand size={15} /> Drag to turn
            </span>
          </div>
          <div className="pip-finish" role="group" aria-label="Mascot finish">
            <span>
              Finish <b>{finishes.find((f) => f.id === finish)?.label}</b>
            </span>
            {finishes.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-label={f.label + ' finish'}
                title={f.label}
                aria-pressed={finish === f.id}
                onClick={() => setFinish(f.id)}
              >
                <i data-swatch={f.id} />
              </button>
            ))}
          </div>
        </div>
        {opened && (
          <section
            className="pip-start"
            id="studio-start"
            tabIndex={-1}
            aria-labelledby="pip-start-title"
          >
            <div>
              <h2 id="pip-start-title">Make yourself at home.</h2>
              <p>Try a sample dataset, or create an account for your own files.</p>
            </div>
            <div className="pip-start-actions">
              <button
                type="button"
                className="pip-primary"
                disabled={actions.demoLoading}
                onClick={actions.onEnterDemo}
              >
                {actions.demoLoading ? 'Opening demo…' : 'Explore demo'} <ArrowRight size={18} />
              </button>
              <button
                type="button"
                className="pip-link"
                onClick={() => actions.onOpenAuth('register')}
              >
                Create account <ArrowUpRight size={15} />
              </button>
            </div>
          </section>
        )}
      </main>
      <footer className="pip-footer">
        <span>
          <i /> DataMind Analyst Workspace
        </span>
        {opened ? (
          <button type="button" onClick={() => visit('entrance')}>
            <RotateCcw size={13} /> Replay entrance
          </button>
        ) : (
          <button type="button" disabled={actions.demoLoading} onClick={actions.onEnterDemo}>
            {actions.demoLoading ? 'Opening demo…' : 'Skip to demo'} <ArrowUpRight size={14} />
          </button>
        )}
      </footer>
    </div>
  );
}
