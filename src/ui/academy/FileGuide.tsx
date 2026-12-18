// Guía de ficheros: qué se versiona, qué se despliega y qué nunca debe salir de tu ordenador.
import { useState } from 'react';
import { FILE_GUIDE, DEPLOY_PATHS, type FileVerdict } from '../../engine/fileRules';
import { Icon } from '../components/Icons';
import { Callout, DataTable } from '../components/common';
import { Markdown } from './Academy';

const VERDICT: Record<FileVerdict, { label: string; cls: string }> = {
  si: { label: 'Yes', cls: 'pill ok' },
  no: { label: 'No', cls: 'pill bad' },
  depende: { label: 'Depends', cls: 'pill warn' },
  na: { label: '—', cls: 'muted' },
};

const Verdict = ({ v }: { v: FileVerdict }) => <span className={VERDICT[v].cls}>{VERDICT[v].label}</span>;

const RULES = `## Five rules for project files

1. **A secret never lives in the code or repository.** On your computer, in a \`.env\` ignored by Git; in Azure, in the app settings or in Key Vault.
2. **\`.gitignore\` is created before the first commit.** It does not protect what is already versioned: that is taken out with \`git rm --cached\`.
3. **What can be regenerated does not go up:** \`node_modules/\`, \`dist/\`, \`.venv/\`, \`bin/\`, \`.terraform/\`. If you upload the lock files (\`package-lock.json\`, \`.terraform.lock.hcl\`), you set the exact versions.
4. **Check the package before deploying** (\`unzip -l app.zip\`, \`git status --ignored\`, \`docker history\`). Azure doesn't filter anything for you.
5. **If a secret leaked, change it.** Delete it from the repository does not erase it from history: \`git log -- .env\` still shows it.

## Check your project in Cloud Shell

\`\`\`bash
cd ~/samples/app-node
git init                                          # si todavía no es un repositorio
git status --ignored                              # «Ignored files»: lo que Git no subirá
git check-ignore -v .env node_modules             # ¿qué regla del .gitignore lo ignora?
zip -qr ~/app.zip . -x ".env" "node_modules/*"    # paquete sin secretos ni dependencias
unzip -l ~/app.zip                                # revisa qué viaja antes de desplegar
\`\`\`

## A professional \`.gitignore\` for Node.js

\`\`\`text
# Dependencias: se reinstalan con "npm ci" a partir de package-lock.json
node_modules/

# Configuración local y secretos: NUNCA al repositorio
.env
.env.*
!.env.example

# Registros, paquetes generados y ficheros del sistema
npm-debug.log*
*.zip
.DS_Store
\`\`\``;

export function FileGuide() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const cats = [...new Set(FILE_GUIDE.map((f) => f.category))];
  const rows = FILE_GUIDE.filter((f) => (!cat || f.category === cat) && (!q || `${f.file} ${f.what} ${f.rule} ${f.category}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="page">
      <div className="breadcrumb">
        <a href="#/academy">Academy</a> <Icon name="chevron" size={10} /> <span>File guide</span>
      </div>
      <h1 style={{ fontSize: 24, margin: '6px 0' }}>File guide</h1>
      <p className="muted" style={{ maxWidth: 820 }}>
        Check what belongs in Git and in a deployment package. Keep local secrets such as <span className="mono">.env</span> outside both.
      </p>
      <Callout kind="warn" title="Do you delete the .env when you deploy?">
        Check the package before you deploy it. App Service extracts the files to <span className="mono">/home/site/wwwroot</span>. The files included depend on <b>how you deploy</b>.
      </Callout>
      <DataTable
        rows={DEPLOY_PATHS}
        rowKey={(r) => r.how}
        columns={[
          { key: 'h', title: 'If you deploy with...', render: (r) => <b>{r.how}</b> },
          { key: 't', title: 'Included files', render: (r) => r.travels },
          { key: 'e', title: 'How to exclude files', render: (r) => <span className="small">{r.exclude}</span> },
        ]}
      />
      <h2 style={{ fontSize: 18, margin: '24px 0 10px' }}>File reference</h2>
      <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
        <input className="input" style={{ width: 260 }} placeholder="Search: .env, tfstate, node_modules..." value={q} onChange={(e) => setQ(e.target.value)} />
        <button className={`btn small${!cat ? ' primary' : ''}`} onClick={() => setCat('')}>
          All
        </button>
        {cats.map((c) => (
          <button key={c} className={`btn small${cat === c ? ' primary' : ''}`} onClick={() => setCat(cat === c ? '' : c)}>
            {c}
          </button>
        ))}
      </div>
      <DataTable
        rows={rows}
        rowKey={(r) => r.file}
        columns={[
          { key: 'f', title: 'File', render: (r) => <span className="mono" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{r.file}</span> },
          { key: 'w', title: 'What is it?', render: (r) => <span className="small">{r.what}</span> },
          { key: 'g', title: 'Git?', render: (r) => <Verdict v={r.git} /> },
          { key: 'd', title: 'Is it unfolding?', render: (r) => <Verdict v={r.deploy} /> },
          { key: 'i', title: 'In the Docker image?', render: (r) => <Verdict v={r.docker} /> },
          { key: 'r', title: 'Professional Rule', render: (r) => <span className="small">{r.rule}</span> },
        ]}
        empty="No file matches the search."
      />
      <div style={{ maxWidth: 860, marginTop: 20 }}>
        <Markdown md={RULES} />
      </div>
    </div>
  );
}
