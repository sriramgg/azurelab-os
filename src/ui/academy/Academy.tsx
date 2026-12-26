// Academia: ruta guiada por niveles, lecciones, ejercicios con validación automática y cuestionarios.
import { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { LEVELS } from './content';
import type { Exercise, Level } from './types';
import { useAcademy, academyProgress, levelStats, levelUnlocked, startExercise, resetExercise, setActive, markLesson, saveQuiz, stepFeedback, revealHint, findExercise, RANKS, XP, currentStop } from './progress';
import { useCloud, navigate, useRoute } from '../hooks';
import { setUi, useUi } from '../uiStore';
import { terminal } from '../terminal/controller';
import { Icon, ServiceIcon } from '../components/Icons';
import { Callout, confirmDialog } from '../components/common';
import { getState } from '../../engine/store';
import { FileGuide } from './FileGuide';

// ---------------------------------------------------------------- markdown

function fill(md: string): string {
  const s = getState();
  return md
    .replace(/\{\{domain\}\}/g, s.tenant.domain)
    .replace(/\{\{upn\}\}/g, s.me.upn)
    .replace(/\{\{user\}\}/g, s.me.upn.split('@')[0])
    .replace(/\{\{sub\}\}/g, s.currentSubscriptionId)
    .replace(/\{\{name\}\}/g, s.me.displayName.split(' ')[0]);
}

export function Markdown({ md, className = 'lesson' }: { md: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const html = useMemo(() => marked.parse(fill(md), { async: false }) as string, [md]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.querySelectorAll('pre').forEach((pre) => {
      if (pre.querySelector('.run-btn')) return;
      const code = pre.querySelector('code');
      if (!code) return;
      const lang = code.className;
      if (!/language-(bash|sh|shell|console)/.test(lang)) return;
      const btn = document.createElement('button');
      btn.className = 'run-btn';
      btn.textContent = 'Try Cloud Shell';
      btn.onclick = () => {
        const lines = (code.textContent ?? '').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
        if (!lines.length) return;
        // Una línea: se escribe en Cloud Shell para que el estudiante la revise y pulse Intro.
        // Varias: se escriben de una en una tras ejecutar la anterior (como al pegar en bash).
        if (lines.length === 1) terminal.typeCommand(lines[0]);
        else {
          for (const l of lines.slice(0, -1)) terminal.runCommand(l);
          terminal.typeAfterQueue(lines[lines.length - 1]);
        }
      };
      pre.appendChild(btn);
    });
    el.querySelectorAll('a[href^="#/"]').forEach((a) => a.addEventListener('click', () => setUi({ shellMax: false })));
  }, [html]);
  return <div ref={ref} className={`md ${className}`.trim()} dangerouslySetInnerHTML={{ __html: html }} />;
}

// ---------------------------------------------------------------- panel principal

function LabFinder() {
  const progress = useAcademy();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const results = LEVELS.flatMap(level => level.exercises.map(ex => ({ level, ex }))).filter(({level, ex}) => {
    const words = [level.title, ...level.skills, ex.title, ex.summary, ...ex.steps.map(step => step.title)].join(' ').toLowerCase();
    return terms.every(term => words.includes(term)) &&
      (filter === 'all' || (filter === 'completed' ? !!progress.done[ex.id] : !progress.done[ex.id]));
  });
  return <section className="page" aria-label="Lab finder">
    <h2>Find a lab</h2>
    <div className="row wrap" style={{gap: 12}}>
      <label style={{flex:1}}>Search labs<input className="input" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Kubernetes, networking, pipelines…"/></label>
      <label>Progress<select className="select" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All labs</option><option value="remaining">Not completed</option><option value="completed">Completed</option></select></label>
    </div>
    {(query.trim() || filter !== 'all') && <>
      <p role="status">{results.length} matching labs</p>
      <div className="file-tree">{results.map(({level,ex}) => {
        const unlocked = levelUnlocked(level);
        return <div key={ex.id} className="file-row" style={{flexWrap:'wrap'}}>
          <div style={{flex:1}}>{unlocked ? <a href={`#/academy/level/${level.id}/exercise/${ex.id}`}>{ex.title}</a> : <strong>{ex.title}</strong>}<div className="muted small">Level {level.id} · {ex.summary}</div></div>
          <span className="muted small">{progress.done[ex.id] ? 'Completed' : unlocked ? `${progress.steps[ex.id]?.length ?? 0}/${ex.steps.length} steps` : 'Locked'}</span>
        </div>;
      })}</div>
    </>}
  </section>;
}

function Dashboard() {
  useAcademy();
  useCloud();
  const p = academyProgress();
  const stop = currentStop();
  const nextXp = p.next ? p.next.xp : p.xp;
  const prevXp = p.rank.xp;
  const pct = p.next ? Math.round(((p.xp - prevXp) / (nextXp - prevXp)) * 100) : 100;
  return (
    <div className="academy">
      <div className="academy-hero">
        <div className="row" style={{ gap: 10, opacity: 0.8 }}>
          <ServiceIcon name="academy" size={22} /> Azure Lab Academy
        </div>
        <h1 style={{ margin: '8px 0 6px' }}>Azure and DevOps learning path</h1>
        <p>Practise in the portal, Cloud Shell and Azure DevOps. Each of the 13 levels includes short lessons and labs that check your work in the local simulator.</p>
        <div className="rank-card">
          <div className="rank-badge">{p.rank.icon}</div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{p.rank.name}</div>
            <div style={{ opacity: 0.85, fontSize: 13 }}>
              {p.xp} XP · {p.exercisesDone}/{p.exercisesTotal} exercises{p.next ? ` · ${nextXp - p.xp} XP for "${p.next.name}"` : ' · Highest rank reached!'}
            </div>
            <div className="progress xp" style={{ marginTop: 8, background: 'rgba(255,255,255,0.18)' }}>
              <div style={{ width: `${pct}%` }} />
            </div>
          </div>
          {stop ? (
            <button className="btn primary" onClick={() => navigate(stop.href)}>
              Continue · {stop.title.length > 38 ? stop.title.slice(0, 38) + '…' : stop.title}
            </button>
          ) : null}
        </div>
        <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
          <a className="btn small" href="#/devops">Azure DevOps release lab</a>
          <a className="btn small" href="#/academy/ficheros">
            📁 File guide for .env, .gitignore, node_modules and more
          </a>
          <a className="btn small" href="#/academy/guide">
            How the Academy Works
          </a>
        </div>
      </div>
      <div className="page" style={{paddingBottom:0}}><Callout kind="info" title="Lab names and existing progress">Instructions are in English. Some exact resource names, sample file paths and identifiers (such as rg-nivel1) are retained so existing labs and saved work continue to function. Use the names shown in each command.</Callout></div>
      <LabFinder />
      <div className="levels">
        {LEVELS.map((l) => {
          const st = levelStats(l);
          const unlocked = levelUnlocked(l);
          return (
            <a key={l.id} className={`level-card${unlocked ? '' : ' locked'}${st.done ? ' done' : ''}`} href={unlocked ? `#/academy/level/${l.id}` : undefined} onClick={(e) => !unlocked && e.preventDefault()} title={unlocked ? '' : 'Complete the previous level exercises to unlock it (or activate the free mode in Settings).'}>
              <div className="row">
                <span className="level-num">{st.done ? '✓' : l.id}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h3>{l.title}</h3>
                  <div className="muted small">{l.subtitle}</div>
                </div>
                <ServiceIcon name={l.icon} size={28} />
              </div>
              <div className="row wrap" style={{ gap: 4 }}>
                {l.skills.slice(0, 5).map((s) => (
                  <span key={s} className="tag">
                    {s}
                  </span>
                ))}
              </div>
              <div className="row small muted" style={{ marginTop: 'auto' }}>
                <span>📖 {st.lessonsDone}/{st.lessonsTotal}</span>
                <span>🧪 {st.exDone}/{st.exTotal}</span>
                <span>📝 {st.quiz ? `${st.quiz.score}/${st.quiz.total}` : '—'}</span>
                <span className="spacer" />
                {!unlocked ? <span>🔒 Locked</span> : st.done ? <span style={{ color: 'var(--success)' }}>Completed</span> : null}
              </div>
              <div className="progress" style={{ height: 4 }}>
                <div style={{ width: `${st.exTotal ? (st.exDone / st.exTotal) * 100 : 0}%`, background: st.done ? 'var(--success)' : undefined }} />
              </div>
            </a>
          );
        })}
      </div>
      <div className="page" style={{ paddingTop: 0 }}>
        <h2 style={{ fontSize: 16, marginBottom: 10 }}>Ranks</h2>
        <div className="row wrap" style={{ gap: 8 }}>
          {RANKS.map((r) => (
            <span key={r.name} className={`pill${p.xp >= r.xp ? ' xp' : ''}`} style={{ height: 28, padding: '0 12px' }}>
              {r.icon} {r.name} · {r.xp} XP
            </span>
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 10 }}>
          XP: {XP.lesson} per lesson, {XP.step} per lab step, {XP.exercise} extra per completed exercise and {XP.quizQuestion} per correct answer.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- nivel

function LevelPage({ level }: { level: Level }) {
  const d = useAcademy();
  const st = levelStats(level);
  return (
    <div className="page narrow">
      <div className="breadcrumb">
        <a href="#/academy">Academy</a> <Icon name="chevron" size={10} /> <span>Level {level.id}</span>
      </div>
      <div className="page-head">
        <ServiceIcon name={level.icon} size={44} />
        <div>
          <h1>
            Level {level.id} · {level.title}
          </h1>
          <div className="subtitle">{level.subtitle}</div>
        </div>
      </div>
      <div className="row wrap" style={{ gap: 6, marginBottom: 18 }}>
        <span className="muted">You'll learn:</span>
        {level.skills.map((s) => (
          <span key={s} className="tag">
            {s}
          </span>
        ))}
      </div>
      <h2 className="section-title">📖 Lessons</h2>
      <div className="file-tree">
        {level.lessons.map((l, i) => (
          <a key={l.id} className="file-row" href={`#/academy/level/${level.id}/lesson/${l.id}`} style={{ color: 'var(--text)', textDecoration: 'none' }}>
            <span className={`status-icon ${d.lessons[l.id] ? 'succeeded' : 'notStarted'}`}>{d.lessons[l.id] ? '✓' : ''}</span>
            <span>
              {i + 1}. {l.title}
            </span>
            <span className="spacer" />
            <span className="muted small">{l.minutes} min</span>
          </a>
        ))}
      </div>
      <h2 className="section-title">🧪 Labs</h2>
      <div className="file-tree">
        {level.exercises.map((e) => {
          const stepsDone = d.steps[e.id]?.length ?? 0;
          return (
            <a key={e.id} className="file-row" href={`#/academy/level/${level.id}/exercise/${e.id}`} style={{ color: 'var(--text)', textDecoration: 'none', alignItems: 'flex-start' }}>
              <span className={`status-icon ${d.done[e.id] ? 'succeeded' : d.started[e.id] ? 'running' : 'notStarted'}`} style={{ marginTop: 2 }}>
                {d.done[e.id] ? '✓' : ''}
              </span>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600 }}>{e.title}</div>
                <div className="muted small">{e.summary}</div>
              </div>
              <span className={`pill ${e.difficulty === 'Fácil' ? 'ok' : e.difficulty === 'Media' ? 'info' : e.difficulty === 'Difícil' ? 'warn' : 'xp'}`}>{{ 'Fácil': 'Easy', 'Media': 'Intermediate', 'Difícil': 'Advanced', 'Reto': 'Challenge' }[e.difficulty]}</span>
              <span className="muted small nowrap" style={{ width: 90, textAlign: 'right' }}>
                {stepsDone}/{e.steps.length} steps
              </span>
            </a>
          );
        })}
      </div>
      <h2 className="section-title">📝 Quiz</h2>
      <div className="card row">
        <div style={{ flex: 1 }}>
          {level.quiz.length} questions to check what you've learned. {st.quiz ? `Best result: ${st.quiz.score}/${st.quiz.total}.` : ''}
        </div>
        <button className="btn" onClick={() => navigate(`/academy/level/${level.id}/quiz`)}>
          {st.quiz ? 'Retry' : 'Start'}
        </button>
      </div>
      {st.done ? (
        <Callout kind="ok" title={`Level ${level.id} completed!`}>
          {LEVELS.find((l) => l.id === level.id + 1) ? (
            <>
              You can move on to the <a href={`#/academy/level/${level.id + 1}`}>level {level.id + 1}: {LEVELS.find((l) => l.id === level.id + 1)!.title}</a>.
            </>
          ) : (
            'You\'ve finished the route. Congratulations!'
          )}
        </Callout>
      ) : null}
    </div>
  );
}

function LessonPage({ level, lessonId }: { level: Level; lessonId: string }) {
  useAcademy();
  const idx = level.lessons.findIndex((l) => l.id === lessonId);
  const lesson = level.lessons[idx];
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollIntoView({ block: 'start' });
  }, [lessonId]);
  if (!lesson) return <div className="page">Lesson not found.</div>;
  const next = level.lessons[idx + 1];
  const goNext = () => {
    markLesson(lesson.id);
    navigate(next ? `/academy/level/${level.id}/lesson/${next.id}` : level.exercises[0] ? `/academy/level/${level.id}/exercise/${level.exercises[0].id}` : `/academy/level/${level.id}`);
  };
  return (
    <div className="page narrow" ref={scroller}>
      <div className="breadcrumb">
        <a href="#/academy">Academy</a> <Icon name="chevron" size={10} /> <a href={`#/academy/level/${level.id}`}>Level {level.id}</a> <Icon name="chevron" size={10} /> <span>Lesson {idx + 1}</span>
      </div>
      <div className="muted small">
        Lesson {idx + 1} of {level.lessons.length} · {lesson.minutes} min read
      </div>
      <Markdown md={`# ${lesson.title}\n\n${lesson.body}`} />
      <div className="btn-row" style={{ margin: '24px 0 40px', maxWidth: 860 }}>
        {idx > 0 ? (
          <button className="btn" onClick={() => navigate(`/academy/level/${level.id}/lesson/${level.lessons[idx - 1].id}`)}>
            ← Previous
          </button>
        ) : null}
        <span className="spacer" />
        <button className="btn primary" onClick={goNext}>
          {next ? 'Next lesson →' : 'Start practising →'}
        </button>
      </div>
    </div>
  );
}

export function StepList({ ex, compact }: { ex: Exercise; compact?: boolean }) {
  const d = useAcademy();
  const done = new Set(d.steps[ex.id] ?? []);
  const firstPending = ex.steps.find((s) => !done.has(s.id));
  return (
    <ul className="steps">
      {ex.steps.map((st, i) => {
        const isDone = done.has(st.id);
        const fb = !isDone && d.started[ex.id] ? stepFeedback(ex.id, st.id) : undefined;
        const hintKey = `${ex.id}/${st.id}`;
        return (
          <li key={st.id} className={`step${isDone ? ' done' : firstPending?.id === st.id ? ' current' : ''}`}>
            <span className="step-check">{isDone ? '✓' : i + 1}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="title">{st.title}</div>
              {!compact && st.detail ? (
                <div className="detail">
                  <Markdown md={st.detail} className="" />
                </div>
              ) : null}
              {fb ? <div className="feedback">⏳ {fb}</div> : null}
              {!compact && st.hint && !isDone ? (
                d.hints[hintKey] ? (
                  <div className="callout" style={{ marginTop: 6, marginBottom: 0 }}>
                    <span>💡</span>
                    <div className="body">
                      <Markdown md={st.hint} className="" />
                    </div>
                  </div>
                ) : (
                  <a className="small" onClick={() => revealHint(hintKey)}>
                    Show hint
                  </a>
                )
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ExercisePage({ level, exId }: { level: Level; exId: string }) {
  const d = useAcademy();
  useCloud();
  const ex = level.exercises.find((e) => e.id === exId);
  const [showSolution, setShowSolution] = useState(false);
  if (!ex) return <div className="page">Exercise not found.</div>;
  const started = d.started[ex.id] !== undefined;
  const done = !!d.done[ex.id];
  const stepsDone = d.steps[ex.id]?.length ?? 0;
  const idx = level.exercises.indexOf(ex);
  const next = level.exercises[idx + 1];
  return (
    <div className="page narrow">
      <div className="breadcrumb">
        <a href="#/academy">Academy</a> <Icon name="chevron" size={10} /> <a href={`#/academy/level/${level.id}`}>Level {level.id}</a> <Icon name="chevron" size={10} /> <span>Lab</span>
      </div>
      <div className="page-head">
        <span style={{ fontSize: 30 }}>🧪</span>
        <div style={{ flex: 1 }}>
          <h1>{ex.title}</h1>
          <div className="subtitle">
            {{ 'Fácil': 'Easy', 'Media': 'Intermediate', 'Difícil': 'Advanced', 'Reto': 'Challenge' }[ex.difficulty]} · ~{ex.minutes} min · {ex.steps.length} steps · {ex.steps.length * XP.step + XP.exercise} XP
          </div>
        </div>
      </div>
      <div className="lesson" style={{ marginBottom: 6 }}>
        <Markdown md={ex.scenario} className="" />
      </div>
      {!started ? (
        <div className="card row" style={{ marginBottom: 18 }}>
          <div style={{ flex: 1 }}>When you press <b>Start</b>The Academy will monitor your simulated cloud and mark every step as soon as you complete it, whether you do it on the portal or in Cloud Shell.</div>
          <button className="btn primary" onClick={() => startExercise(ex)}>
            Start lab
          </button>
        </div>
      ) : (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="row">
            <b>
              Progreso: {stepsDone}/{ex.steps.length}
            </b>
            <span className="spacer" />
            {!done && d.active !== ex.id ? (
              <button className="btn small" onClick={() => setActive(ex.id)}>
                Pin to sidebar
              </button>
            ) : null}
            <button className="btn small" onClick={() => setUi({ shellOpen: true })}>
              <Icon name="shell" size={14} /> Open Cloud Shell
            </button>
            <button
              className="btn small"
              onClick={async () => {
                if (await confirmDialog({ title: 'Restart lab', message: 'The progress of this exercise will be deleted (the resources you created are not deleted).', confirmText: 'Restart' })) resetExercise(ex);
              }}
            >
              Restart
            </button>
          </div>
          <div className="progress xp" style={{ marginTop: 8 }}>
            <div style={{ width: `${(stepsDone / ex.steps.length) * 100}%` }} />
          </div>
        </div>
      )}
      <StepList ex={ex} />
      {done ? (
        <div className="card celebrate" style={{ marginTop: 18 }}>
          <div className="emoji">🎉</div>
          <h2>Lab complete!</h2>
          {ex.wrapUp ? (
            <div style={{ textAlign: 'left', maxWidth: 680, margin: '12px auto 0' }}>
              <Markdown md={ex.wrapUp} />
            </div>
          ) : null}
          <div className="btn-row" style={{ justifyContent: 'center', marginTop: 14 }}>
            {next ? (
              <button className="btn primary" onClick={() => navigate(`/academy/level/${level.id}/exercise/${next.id}`)}>
                Next lab →
              </button>
            ) : (
              <button className="btn primary" onClick={() => navigate(`/academy/level/${level.id}/quiz`)}>
                Take the quiz →
              </button>
            )}
          </div>
        </div>
      ) : null}
      <div style={{ margin: '22px 0 40px' }}>
        <a onClick={() => setShowSolution(!showSolution)}>{showSolution ? 'Hide the solution' : 'Stuck? See the reference solution'}</a>
        {showSolution ? (
          <div className="card" style={{ marginTop: 10 }}>
            <Markdown md={ex.solution} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function QuizPage({ level }: { level: Level }) {
  useAcademy();
  const [answers, setAnswers] = useState<(number | null)[]>(level.quiz.map(() => null));
  const [submitted, setSubmitted] = useState(false);
  const score = answers.filter((a, i) => a === level.quiz[i].answer).length;
  return (
    <div className="page narrow">
      <div className="breadcrumb">
        <a href="#/academy">Academy</a> <Icon name="chevron" size={10} /> <a href={`#/academy/level/${level.id}`}>Level {level.id}</a> <Icon name="chevron" size={10} /> <span>Quiz</span>
      </div>
      <div className="page-head">
        <span style={{ fontSize: 30 }}>📝</span>
        <h1>Quiz · {level.title}</h1>
      </div>
      {level.quiz.map((q, i) => (
        <div key={i} className="quiz-q card">
          <div style={{ fontWeight: 600, marginBottom: 6 }}>
            {i + 1}. {q.q}
          </div>
          {q.options.map((o, j) => {
            const chosen = answers[i] === j;
            const cls = submitted ? (j === q.answer ? ' right' : chosen ? ' wrong' : '') : chosen ? ' chosen' : '';
            return (
              <div key={j} className={`quiz-opt${cls}`} onClick={() => !submitted && setAnswers(answers.map((a, k) => (k === i ? j : a)))}>
                <input type="radio" checked={chosen} readOnly />
                <span>{o}</span>
              </div>
            );
          })}
          {submitted ? <div className={`small ${answers[i] === q.answer ? '' : ''}`} style={{ marginTop: 6, color: 'var(--text-2)' }}>{answers[i] === q.answer ? '✅ ' : '❌ '}{q.explain}</div> : null}
        </div>
      ))}
      <div className="btn-row" style={{ marginBottom: 40 }}>
        {!submitted ? (
          <button
            className="btn primary"
            disabled={answers.some((a) => a === null)}
            onClick={() => {
              setSubmitted(true);
              saveQuiz(level.id, answers as number[], score, level.quiz.length);
            }}
          >
            Check answers
          </button>
        ) : (
          <>
            <span style={{ fontSize: 16, fontWeight: 600 }}>
              Resultado: {score}/{level.quiz.length} {score === level.quiz.length ? '🏆' : score >= level.quiz.length / 2 ? '👍' : '📚'}
            </span>
            <button
              className="btn"
              onClick={() => {
                setSubmitted(false);
                setAnswers(level.quiz.map(() => null));
              }}
            >
              Retry
            </button>
            <button className="btn primary" onClick={() => navigate(`/academy/level/${level.id}`)}>
              Back to Level
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function Guide() {
  return (
    <div className="page narrow">
      <div className="breadcrumb">
        <a href="#/academy">Academy</a> <Icon name="chevron" size={10} /> <span>How it works</span>
      </div>
      <Markdown
        md={`# How does Azure Lab work

Azure Lab is a local simulator. It saves your practice resources, Cloud Shell files and progress on the local server. No Azure subscription is needed.

## The three tools you will use

| Tool | Why | How to open it |
| --- | --- | --- |
| **Portal** | Create and manage resources with graphical interface | That's what you're seeing. |
| **Cloud Shell** | Bash + Azure CLI (\`az\`), \`kubectl\`, \`terraform\`, \`git\`, \`docker\`... | Icon \`>_\` from the top bar |
| **Azure DevOps** | Git repos, CI/CD pipelines, environments and approvals | DevOps icon from the top bar |

## How a lab is validated

1. Open the lab and press **Start**.
2. Work as you like: portal, CLI or pipelines. The side panel shows you the steps.
3. Each step is marked only when the cloud meets the condition (for example, "there is a VM running with port 80 open").

## Cloud Shell Shortcuts

- \`↑\` / \`↓\`: History · \`Tab\`: Autocomplete \`az\` commands, routes and subcommands
- \`Ctrl+C\`: cancel · \`Ctrl+L\`: clean · \`Ctrl+A\` / \`Ctrl+E\`: start/end of line
- \`code file\`: Opens the editor · \`az <group> --help\`: help from any command
- The \`~/samples\` folder contains a static website, a Node.js app, ARM, Bicep and Terraform templates, Kubernetes manifests and a pipeline.

## Tips

- Use **Settings** to adjust provisioning speed, change the theme or reset the simulated cloud.
- The costs are simulated: 1 real minute = 1 hour billed. Stop or remove what you do not use.
- If you get stuck, each step has a **track** and each lab a **reference solution**.
`}
      />
    </div>
  );
}

// ---------------------------------------------------------------- panel flotante del laboratorio

export function LabPanel() {
  const d = useAcademy();
  const u = useUi();
  const route = useRoute();
  if (!d.active) return null;
  const found = findExercise(d.active);
  if (!found) return null;
  const { ex, level } = found;
  if (route.path.includes(`/exercise/${ex.id}`) || route.parts[0] === 'devops' && u.shellMax) return null;
  const doneCount = d.steps[ex.id]?.length ?? 0;
  const finished = !!d.done[ex.id];
  return (
    <div className={`lab-panel${u.labCollapsed ? ' collapsed' : ''}`} style={u.shellOpen && !u.shellMax ? { bottom: u.shellHeight + 16 } : undefined}>
      <div className="lab-panel-head" onClick={() => setUi({ labCollapsed: !u.labCollapsed })}>
        <span>🧪</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ex.title}</div>
          <div className="muted small">
            Level {level.id} · {doneCount}/{ex.steps.length} steps {finished ? '· Completed' : ''}
          </div>
        </div>
        <Icon name={u.labCollapsed ? 'chevronDown' : 'minimize'} size={14} />
      </div>
      {!u.labCollapsed ? (
        <div className="lab-panel-body">
          <div className="progress xp" style={{ marginBottom: 6 }}>
            <div style={{ width: `${(doneCount / ex.steps.length) * 100}%` }} />
          </div>
          <StepList ex={ex} compact />
          <div className="btn-row" style={{ marginTop: 8 }}>
            <button className="btn small primary" onClick={() => navigate(`/academy/level/${level.id}/exercise/${ex.id}`)}>
              See instructions
            </button>
            <button className="btn small" onClick={() => setActive(null)}>
              Hide
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- enrutado

export function AcademyRoute() {
  const route = useRoute();
  const parts = route.parts;
  if (parts[1] === 'guide') return <Guide />;
  if (parts[1] === 'ficheros') return <FileGuide />;
  if (parts[1] === 'level') {
    const level = LEVELS.find((l) => l.id === Number(parts[2]));
    if (!level) return <Dashboard />;
    if (!levelUnlocked(level))
      return (
        <div className="page narrow">
          <Callout kind="warn" title="Blocked level">
            Complete level laboratories {level.id - 1} to unlock it, or activate the <b>free mode</b> in Settings. <a href="#/academy">Back to the Academy</a>
          </Callout>
        </div>
      );
    if (parts[3] === 'lesson') return <LessonPage level={level} lessonId={parts[4]} />;
    if (parts[3] === 'exercise') return <ExercisePage level={level} exId={parts[4]} />;
    if (parts[3] === 'quiz') return <QuizPage level={level} />;
    return <LevelPage level={level} />;
  }
  return <Dashboard />;
}
