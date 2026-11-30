import './public-website.css';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  CircleHelp,
  Database,
  FileChartColumnIncreasing,
  FileSearch,
  Gauge,
  Menu,
  MessageSquare,
  Network,
  Play,
  Send,
  Sparkles,
  Table2,
  WandSparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { apiFetch } from '../lib/api';

export type PublicPage = 'home' | 'features' | 'agents' | 'how-it-works' | 'about' | 'contact';

interface PublicWebsiteProps {
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onEnterDemo: () => Promise<void>;
  demoLoading: boolean;
}

type AgentCategory = 'Core' | 'Explore' | 'Output';

interface AgentDefinition {
  id: string;
  category: AgentCategory;
  number: string;
  title: string;
  eyebrow: string;
  description: string;
  deliverable: string;
  tools: string[];
  Icon: React.ComponentType<{ className?: string }>;
}

const AGENTS: AgentDefinition[] = [
  {
    id: 'cleaning',
    category: 'Core',
    number: '01',
    title: 'Cleaning Agent',
    eyebrow: 'Repair the signal',
    description: 'Profiles CSV structure, surfaces missingness and duplicates, then proposes reviewable transformations.',
    deliverable: 'A versioned cleaned dataset with an auditable change report.',
    tools: ['CSV parser', 'Quality report', 'Version history'],
    Icon: WandSparkles,
  },
  {
    id: 'profiling',
    category: 'Core',
    number: '02',
    title: 'Profiling Agent',
    eyebrow: 'Understand the shape',
    description: 'Turns raw columns into distributions, null patterns, type signals, and outlier review flags.',
    deliverable: 'A readable statistical profile before decisions are made.',
    tools: ['Type inference', 'Null map', 'Distribution view'],
    Icon: Gauge,
  },
  {
    id: 'analysis',
    category: 'Explore',
    number: '03',
    title: 'Analysis Agent',
    eyebrow: 'Ask better questions',
    description: 'Uses schema-aware reasoning and read-only SQL to trace the evidence behind a business question.',
    deliverable: 'Validated analysis with the source query and result context.',
    tools: ['Schema explorer', 'Read-only SQL', 'Result table'],
    Icon: Database,
  },
  {
    id: 'visualization',
    category: 'Explore',
    number: '04',
    title: 'Visualization Agent',
    eyebrow: 'Make the pattern visible',
    description: 'Transforms validated columns into interactive charts with exports that match active filters and aggregation.',
    deliverable: 'An explorable chart specification and exportable series.',
    tools: ['Chart builder', 'Filters', 'SVG export'],
    Icon: BarChart3,
  },
  {
    id: 'reports',
    category: 'Output',
    number: '05',
    title: 'Report Agent',
    eyebrow: 'Bring the evidence together',
    description: 'Organizes approved findings, notable movement, and supporting artifacts into a concise decision brief.',
    deliverable: 'A shareable analytical narrative rooted in workspace artifacts.',
    tools: ['Insight synthesis', 'Citations', 'Export-ready brief'],
    Icon: FileChartColumnIncreasing,
  },
  {
    id: 'orchestrator',
    category: 'Output',
    number: '06',
    title: 'Orchestrator',
    eyebrow: 'Coordinate the work',
    description: 'Routes a request to the right specialist while keeping dataset, document, and database context visible.',
    deliverable: 'A clear task trail across collaborating agents.',
    tools: ['Context routing', 'Task status', 'Artifact links'],
    Icon: Network,
  },
];

const WORKFLOW = [
  {
    id: 'upload',
    number: '01',
    title: 'Bring in the raw material.',
    description: 'Start with a CSV, a database schema, or a source document. DataMind preserves the original before work begins.',
    detail: 'Original dataset locked',
  },
  {
    id: 'profile',
    number: '02',
    title: 'See what needs attention.',
    description: 'The profile makes structural issues legible: missing values, duplicate rows, field types, distributions, and review flags.',
    detail: 'Quality findings mapped',
  },
  {
    id: 'collaborate',
    number: '03',
    title: 'Let specialized agents collaborate.',
    description: 'Cleaning, visualization, and analysis use the same selected dataset version—not disconnected copies of your work.',
    detail: 'Shared workspace context',
  },
  {
    id: 'decide',
    number: '04',
    title: 'Leave with evidence, not a black box.',
    description: 'Inspect the audit trail, chart data, query output, and source excerpts behind every conclusion before exporting.',
    detail: 'Artifacts ready to inspect',
  },
] as const;

const NAV_ITEMS = [
  { id: 'agents', label: 'Agents' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'product', label: 'Product' },
  { id: 'contact', label: 'Contact' },
] as const;

function splitHeadline(text: string) {
  return text.split(' ').map((word, index) => (
    <motion.span
      key={`${word}-${index}`}
      className="landing-word"
      initial={{ y: '110%', opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.72, delay: 0.16 + index * 0.075, ease: [0.16, 1, 0.3, 1] }}
    >
      {word}
    </motion.span>
  ));
}

export function PublicWebsite({ onOpenAuth, onEnterDemo, demoLoading }: PublicWebsiteProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [dockInverted, setDockInverted] = useState(false);
  const [agentCategory, setAgentCategory] = useState<AgentCategory | 'All'>('All');
  const [selectedAgent, setSelectedAgent] = useState('cleaning');
  const [flippedAgent, setFlippedAgent] = useState<string | null>(null);
  const [activeWorkflow, setActiveWorkflow] = useState('upload');
  const [contactForm, setContactForm] = useState({ name: '', email: '', subject: '', message: '' });
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactSuccess, setContactSuccess] = useState(false);
  const pageRef = useRef<HTMLDivElement | null>(null);

  const visibleAgents = useMemo(
    () => AGENTS.filter((agent) => agentCategory === 'All' || agent.category === agentCategory),
    [agentCategory]
  );
  const selectedAgentData = AGENTS.find((agent) => agent.id === selectedAgent) ?? AGENTS[0];

  useEffect(() => {
    const root = pageRef.current;
    if (!root || !('IntersectionObserver' in window)) return;
    const activeDarkSections = new Set<Element>();
    const darkObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) activeDarkSections.add(entry.target);
          else activeDarkSections.delete(entry.target);
        }
        setDockInverted(activeDarkSections.size > 0);
      },
      { threshold: 0.38 }
    );
    const workflowObserver = new IntersectionObserver(
      (entries) => {
        const active = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (active) setActiveWorkflow(active.target.getAttribute('data-workflow-step') || 'upload');
      },
      { threshold: [0.35, 0.55, 0.72] }
    );
    root.querySelectorAll('[data-dark-stage]').forEach((element) => darkObserver.observe(element));
    root.querySelectorAll('[data-workflow-step]').forEach((element) => workflowObserver.observe(element));
    return () => {
      darkObserver.disconnect();
      workflowObserver.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const root = pageRef.current;
    const prefersReducedMotion =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!root || prefersReducedMotion) return;

    gsap.registerPlugin(ScrollTrigger);
    const context = gsap.context(() => {
      gsap.to('.landing-hero-orb--one', {
        yPercent: 18,
        xPercent: -5,
        ease: 'none',
        scrollTrigger: {
          trigger: '.landing-hero',
          start: 'top top',
          end: 'bottom top',
          scrub: 0.7,
        },
      });
      gsap.from('.landing-network-content > *', {
        y: 32,
        opacity: 0,
        stagger: 0.12,
        duration: 0.72,
        ease: 'power3.out',
        scrollTrigger: {
          trigger: '.landing-network',
          start: 'top 68%',
          once: true,
        },
      });
      gsap.from('.landing-map-node', {
        scale: 0.82,
        opacity: 0,
        stagger: 0.08,
        duration: 0.5,
        ease: 'back.out(1.3)',
        scrollTrigger: {
          trigger: '.landing-network-map',
          start: 'top 70%',
          once: true,
        },
      });
      gsap.from('.landing-artifact-paper', {
        y: 46,
        rotation: -1,
        opacity: 0,
        duration: 0.8,
        ease: 'power3.out',
        scrollTrigger: {
          trigger: '.landing-artifact',
          start: 'top 70%',
          once: true,
        },
      });
      ScrollTrigger.matchMedia({
        '(min-width: 841px)': () => {
          gsap.to('.landing-network-map', {
            scale: 1.035,
            ease: 'none',
            scrollTrigger: {
              trigger: '.landing-network',
              start: 'top bottom',
              end: 'bottom top',
              scrub: 1,
            },
          });
        },
      });
    }, root);
    return () => context.revert();
  }, []);

  const scrollTo = (id: string) => {
    setMenuOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleContactSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setContactError(null);
    setContactSuccess(false);
    setContactSubmitting(true);
    try {
      await apiFetch('/contact', { method: 'POST', body: JSON.stringify(contactForm) });
      setContactSuccess(true);
      setContactForm({ name: '', email: '', subject: '', message: '' });
    } catch (error) {
      setContactError(error instanceof Error ? error.message : 'Could not send your message.');
    } finally {
      setContactSubmitting(false);
    }
  };

  return (
    <div ref={pageRef} className="landing" id="top">
      <a className="landing-skip" href="#agents">Skip to DataMind agents</a>

      <header className="landing-topbar" aria-label="DataMind navigation">
        <button type="button" className="landing-brand" onClick={() => scrollTo('top')} aria-label="Back to top">
          <span className="landing-brand-mark"><Sparkles className="w-3.5 h-3.5" /></span>
          <span>DataMind<span className="landing-brand-dot">AI</span></span>
        </button>
        <nav className="landing-topnav" aria-label="Primary">
          {NAV_ITEMS.slice(0, 3).map((item) => (
            <button key={item.id} type="button" onClick={() => scrollTo(item.id)}>{item.label}</button>
          ))}
        </nav>
        <button type="button" className="landing-top-action" onClick={() => onOpenAuth('login')}>Open workspace <ArrowUpRight className="w-3.5 h-3.5" /></button>
      </header>

      <main>
        <section className="landing-hero" aria-labelledby="landing-hero-title">
          <div className="landing-hero-grid" aria-hidden="true" />
          <div className="landing-hero-orb landing-hero-orb--one" aria-hidden="true" />
          <div className="landing-hero-orb landing-hero-orb--two" aria-hidden="true" />
          <div className="landing-hero-content">
            <motion.p className="landing-kicker" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.08, duration: 0.4 }}>
              Multi-agent analytical workspace
            </motion.p>
            <h1 id="landing-hero-title" className="landing-hero-title">
              <span className="landing-headline-line">{splitHeadline('Turn raw data')}</span>
              <span className="landing-headline-line landing-headline-line--offset">{splitHeadline('into clear decisions.')}</span>
            </h1>
            <motion.p className="landing-hero-copy" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.7, duration: 0.5 }}>
              DataMind AI gives data teams a calm, traceable way to clean files, explore patterns, build charts, and explain what changed.
            </motion.p>
            <motion.div className="landing-hero-actions" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.78, duration: 0.5 }}>
              <button type="button" className="landing-primary" onClick={() => onOpenAuth('register')}>Start with DataMind <ArrowRight className="w-4 h-4" /></button>
              <button type="button" className="landing-quiet-action" onClick={() => scrollTo('workflow')}><Play className="w-3.5 h-3.5 fill-current" /> See the workflow</button>
            </motion.div>
          </div>
          <motion.div className="landing-data-canvas" initial={{ opacity: 0, y: 32 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.55, duration: 0.8, ease: [0.16, 1, 0.3, 1] }}>
            <div className="landing-canvas-toolbar"><span className="landing-live-dot" /> Sample workspace <span className="landing-canvas-path">/ sales_2026.csv</span></div>
            <div className="landing-canvas-body">
              <div className="landing-table-preview">
                <div className="landing-table-row landing-table-head"><span>Region</span><span>Pipeline</span><span>Quality</span><span>Trend</span></div>
                <div className="landing-table-row"><span>North</span><span>$248k</span><span><i className="landing-quality landing-quality--high" /> 98%</span><span className="landing-spark landing-spark--up" /></div>
                <div className="landing-table-row"><span>West</span><span>$176k</span><span><i className="landing-quality landing-quality--mid" /> 86%</span><span className="landing-spark landing-spark--flat" /></div>
                <div className="landing-table-row"><span>East</span><span>$112k</span><span><i className="landing-quality landing-quality--watch" /> 74%</span><span className="landing-spark landing-spark--down" /></div>
              </div>
              <div className="landing-hero-chart" aria-label="Illustrative trend chart">
                <div className="landing-chart-label">Monthly revenue</div>
                <svg viewBox="0 0 310 130" role="img" aria-label="Revenue increasing across six months">
                  <path d="M4 111 C30 103, 48 94, 71 96 S111 81, 130 85 S167 62, 188 69 S227 35, 250 46 S279 19, 306 12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                  <path d="M4 111 C30 103, 48 94, 71 96 S111 81, 130 85 S167 62, 188 69 S227 35, 250 46 S279 19, 306 12 L306 130 L4 130 Z" className="landing-chart-fill" />
                </svg>
                <span className="landing-chart-value">+18.4%</span>
              </div>
            </div>
          </motion.div>
          <button type="button" className="landing-scroll-cue" onClick={() => scrollTo('network')} aria-label="Scroll to agent network"><span /> Explore the agent network</button>
        </section>

        <section id="network" className="landing-network" data-dark-stage aria-labelledby="network-title">
          <div className="landing-network-content">
            <p className="landing-kicker landing-kicker--dark">One workspace, shared context</p>
            <h2 id="network-title" className="landing-network-title"><span>Six specialized agents.</span><span>One analytical mind.</span></h2>
            <p className="landing-network-copy">A request does not disappear into a generic chat. DataMind preserves the dataset, source, and artifact each specialist needs to do accountable work.</p>
          </div>
          <div className="landing-network-map" aria-label="Interactive DataMind agent network">
            <span className="landing-map-core"><Bot className="w-5 h-5" /> DataMind</span>
            {AGENTS.map((agent, index) => {
              const Icon = agent.Icon;
              return <button key={agent.id} type="button" onClick={() => { setSelectedAgent(agent.id); scrollTo('agents'); }} className={`landing-map-node landing-map-node--${index + 1} ${selectedAgent === agent.id ? 'is-active' : ''}`}><Icon className="w-3.5 h-3.5" /> {agent.title.replace(' Agent', '')}</button>;
            })}
            <span className="landing-map-line landing-map-line--one" /><span className="landing-map-line landing-map-line--two" /><span className="landing-map-line landing-map-line--three" /><span className="landing-map-line landing-map-line--four" />
          </div>
          <div className="landing-network-foot"><span>Dataset versions</span><span>→</span><span>Agent actions</span><span>→</span><span>Inspectable evidence</span></div>
        </section>

        <section id="agents" className="landing-agents" aria-labelledby="agents-title">
          <div className="landing-section-intro">
            <p className="landing-kicker">The right specialist, in the right moment</p>
            <h2 id="agents-title">Meet the agents behind the work.</h2>
            <p>Tap a card to see the evidence it leaves behind. Select a role in the network above to bring it into focus.</p>
          </div>
          <div className="landing-agent-filters" role="tablist" aria-label="Filter DataMind agents">
            {(['All', 'Core', 'Explore', 'Output'] as const).map((category) => <button key={category} type="button" role="tab" aria-selected={agentCategory === category} onClick={() => setAgentCategory(category)}>{category}</button>)}
          </div>
          <div className="landing-agent-track" aria-live="polite">
            {visibleAgents.map((agent) => {
              const Icon = agent.Icon;
              const isFlipped = flippedAgent === agent.id;
              return <motion.article
                key={agent.id}
                className={`landing-agent-card ${selectedAgent === agent.id ? 'is-selected' : ''} ${isFlipped ? 'is-flipped' : ''}`}
                role="button"
                tabIndex={0}
                aria-label={`${agent.title}. ${isFlipped ? 'Show overview' : 'Show deliverable'}`}
                onClick={() => { setSelectedAgent(agent.id); setFlippedAgent(isFlipped ? null : agent.id); }}
                onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedAgent(agent.id); setFlippedAgent(isFlipped ? null : agent.id); } }}
                whileHover={{ y: -6 }}
                transition={{ type: 'spring', stiffness: 360, damping: 27 }}
              >
                <div className="landing-agent-card-inner">
                  <div className="landing-agent-card-front">
                    <div className="landing-agent-card-top"><span>{agent.number}</span><span>{agent.category}</span></div>
                    <div className="landing-agent-icon"><Icon className="w-5 h-5" /></div>
                    <p className="landing-agent-eyebrow">{agent.eyebrow}</p>
                    <h3>{agent.title}</h3>
                    <p>{agent.description}</p>
                    <span className="landing-card-hint">Tap for deliverable <ArrowUpRight className="w-3.5 h-3.5" /></span>
                  </div>
                  <div className="landing-agent-card-back">
                    <p className="landing-agent-eyebrow">What it returns</p>
                    <h3>{agent.deliverable}</h3>
                    <ul>{agent.tools.map((tool) => <li key={tool}><Check className="w-3.5 h-3.5" />{tool}</li>)}</ul>
                    <span className="landing-card-hint">Tap to return <ArrowRight className="w-3.5 h-3.5" /></span>
                  </div>
                </div>
              </motion.article>;
            })}
          </div>
        </section>

        <section id="workflow" className="landing-workflow" aria-labelledby="workflow-title">
          <div className="landing-workflow-header">
            <p className="landing-kicker">A workflow you can inspect</p>
            <h2 id="workflow-title">Data in. Context shared. Decisions explained.</h2>
          </div>
          <div className="landing-workflow-layout">
            <aside className="landing-workflow-preview" aria-live="polite">
              <ProductPreview stage={activeWorkflow} />
            </aside>
            <div className="landing-workflow-steps">
              {WORKFLOW.map((step) => (
                <article key={step.id} data-workflow-step={step.id} className={`landing-workflow-step ${activeWorkflow === step.id ? 'is-active' : ''}`}>
                  <span className="landing-step-number">{step.number}</span>
                  <div>
                    <p className="landing-step-detail">{step.detail}</p>
                    <h3>{step.title}</h3>
                    <p>{step.description}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="product" className="landing-artifact" data-dark-stage aria-labelledby="artifact-title">
          <div className="landing-artifact-copy">
            <p className="landing-kicker landing-kicker--dark">Artifacts, not mystery</p>
            <h2 id="artifact-title">Every insight stays connected to its evidence.</h2>
            <p>Compare the original and cleaned versions, trace a chart to its active series, or inspect a result table before you share it. The work remains yours to question.</p>
            <button type="button" className="landing-light-action" onClick={() => onEnterDemo()} disabled={demoLoading}>{demoLoading ? 'Preparing demo…' : 'Open the sample workspace'} <ArrowRight className="w-4 h-4" /></button>
          </div>
          <div className="landing-artifact-paper" aria-label="Illustrative DataMind analysis packet">
            <div className="landing-paper-header"><span>DataMind / decision brief</span><span>Sample artifact</span></div>
            <h3>Revenue quality review</h3>
            <p className="landing-paper-lede">The Q2 pipeline is growing, while one regional source needs an owner review before forecast publication.</p>
            <div className="landing-paper-metrics"><div><span>Completeness</span><strong>97.6%</strong></div><div><span>Duplicate rows</span><strong>3</strong></div><div><span>Review flags</span><strong>1</strong></div></div>
            <div className="landing-paper-chart"><span>Qualified pipeline</span><i /><i /><i /><i /><i /><i /></div>
            <div className="landing-paper-citation"><FileSearch className="w-4 h-4" /><span>Derived from cleaned dataset version and active chart series.</span></div>
          </div>
        </section>

        <section id="contact" className="landing-contact" aria-labelledby="contact-title">
          <div className="landing-contact-intro">
            <p className="landing-kicker">Bring a real workflow</p>
            <h2 id="contact-title">Tell us where the analysis slows down.</h2>
            <p>Questions about deployment, data sources, or a specific workflow? Send the context and DataMind will keep it with your inquiry.</p>
            <div className="landing-contact-note"><MessageSquare className="w-4 h-4" /> No sales theatre—just the details we need to help.</div>
          </div>
          <form className="landing-contact-form" onSubmit={handleContactSubmit}>
            {contactSuccess && <div className="landing-form-success"><CheckCircle2 className="w-4 h-4" /> Message received. We logged your inquiry.</div>}
            {contactError && <div className="landing-form-error">{contactError}</div>}
            <div className="landing-form-grid">
              <label>Name<input value={contactForm.name} onChange={(event) => setContactForm({ ...contactForm, name: event.target.value })} required placeholder="Alex Rivera" /></label>
              <label>Email<input value={contactForm.email} onChange={(event) => setContactForm({ ...contactForm, email: event.target.value })} required type="email" placeholder="alex@company.com" /></label>
            </div>
            <label>What are you trying to understand?<input value={contactForm.subject} onChange={(event) => setContactForm({ ...contactForm, subject: event.target.value })} placeholder="Quarterly revenue review" /></label>
            <label>Context<textarea value={contactForm.message} onChange={(event) => setContactForm({ ...contactForm, message: event.target.value })} required rows={4} placeholder="Describe the dataset, question, or workflow you want to improve…" /></label>
            <button type="submit" className="landing-primary" disabled={contactSubmitting}>{contactSubmitting ? 'Sending…' : 'Send inquiry'} <Send className="w-4 h-4" /></button>
          </form>
        </section>

        <section className="landing-final" data-dark-stage aria-labelledby="final-title">
          <div className="landing-final-grid" aria-hidden="true" />
          <div className="landing-final-content">
            <p className="landing-kicker landing-kicker--dark">Your data. Your decisions.</p>
            <h2 id="final-title">Meet your next analytical collaborator.</h2>
            <p>Start in a real workspace with demo datasets, a queryable SQLite sample, and a document brief—then bring your own work when you are ready.</p>
            <div className="landing-final-actions"><button type="button" className="landing-light-action" onClick={() => onEnterDemo()} disabled={demoLoading}>{demoLoading ? 'Starting demo…' : 'Explore the demo'} <ArrowRight className="w-4 h-4" /></button><button type="button" className="landing-final-link" onClick={() => onOpenAuth('register')}>Create an account</button></div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <button type="button" className="landing-brand" onClick={() => scrollTo('top')}><span className="landing-brand-mark"><Sparkles className="w-3.5 h-3.5" /></span><span>DataMind<span className="landing-brand-dot">AI</span></span></button>
        <span>Multi-agent data analysis, designed for review.</span>
        <div>{NAV_ITEMS.map((item) => <button key={item.id} type="button" onClick={() => scrollTo(item.id)}>{item.label}</button>)}</div>
      </footer>

      <aside className={`landing-dock ${dockInverted ? 'landing-dock--light' : ''}`} aria-label="Quick actions">
        <button type="button" className="landing-dock-start" onClick={() => onOpenAuth('register')}><Play className="w-3 h-3 fill-current" /> Start with DataMind</button>
        <button type="button" className="landing-dock-icon" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}</button>
        <button type="button" className="landing-dock-icon" aria-label="Ask about DataMind" aria-expanded={helpOpen} onClick={() => setHelpOpen((open) => !open)}><CircleHelp className="w-4 h-4" /></button>
      </aside>

      <AnimatePresence>
        {menuOpen && <motion.div className="landing-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><motion.div className="landing-menu-panel" initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 16, opacity: 0 }}><div className="landing-menu-heading"><span>Navigate</span><button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu"><X className="w-4 h-4" /></button></div>{NAV_ITEMS.map((item) => <button key={item.id} type="button" onClick={() => scrollTo(item.id)}>{item.label}<ArrowUpRight className="w-4 h-4" /></button>)}<button type="button" onClick={() => onOpenAuth('login')}>Open workspace <ArrowUpRight className="w-4 h-4" /></button></motion.div></motion.div>}
        {helpOpen && <motion.div className="landing-help" initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.98 }}><button type="button" className="landing-help-close" onClick={() => setHelpOpen(false)} aria-label="Close help"><X className="w-4 h-4" /></button><Bot className="w-5 h-5" /><h2>What can DataMind do?</h2><p>Start with a CSV or document, inspect the profile, then ask an agent to clean, chart, query, or explain the evidence.</p><button type="button" onClick={() => { setHelpOpen(false); void onEnterDemo(); }}>Try the demo <ArrowRight className="w-4 h-4" /></button></motion.div>}
      </AnimatePresence>
    </div>
  );
}

function ProductPreview({ stage }: { stage: string }) {
  const stageInfo = {
    upload: { label: 'Original dataset', value: 'sales_2026.csv', detail: '18 rows · 9 columns', bars: [32, 48, 42, 64, 51, 72] },
    profile: { label: 'Profile findings', value: '3 review points', detail: 'Missing values · duplicates · outliers', bars: [54, 78, 36, 60, 47, 31] },
    collaborate: { label: 'Agent run', value: 'Shared context', detail: 'Cleaning → visualization → analysis', bars: [28, 45, 68, 61, 83, 94] },
    decide: { label: 'Decision brief', value: 'Evidence attached', detail: 'Dataset version · chart series · audit trail', bars: [35, 53, 50, 76, 70, 88] },
  }[stage] ?? { label: 'Original dataset', value: 'sales_2026.csv', detail: '18 rows · 9 columns', bars: [32, 48, 42, 64, 51, 72] };

  return <div className="landing-product-preview">
    <div className="landing-preview-top"><span className="landing-live-dot" /> DataMind / workflow</div>
    <div className="landing-preview-stage"><p>{stageInfo.label}</p><h3>{stageInfo.value}</h3><span>{stageInfo.detail}</span></div>
    <div className="landing-preview-bars">{stageInfo.bars.map((height, index) => <i key={`${stage}-${index}`} style={{ height: `${height}%` }} />)}</div>
    <div className="landing-preview-bottom"><span>Inspectable output</span><span>↗</span></div>
  </div>;
}
