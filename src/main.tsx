import { hydrate } from './engine/persistence';

async function start() {
  try {
    await hydrate(import.meta.env.PROD);
    await import('./boot');
  } catch (err) {
    console.error('Azure Lab startup stopped', err);
    const root = document.getElementById('root')!;
    root.style.cssText = 'font:16px/1.6 system-ui;max-width:680px;margin:10vh auto;padding:24px';
    const title = document.createElement('h2');
    title.textContent = 'Azure Lab could not safely open the saved data';
    const note = document.createElement('p');
    note.textContent = 'Check Docker Desktop and run CHECK_STORAGE.bat. Keep your browser data and Docker volume. No blank lab was loaded.';
    const button = document.createElement('button');
    button.textContent = 'Try again';
    button.onclick = () => location.reload();
    root.replaceChildren(title, note, button);
    for (const [label, key] of [['cloud', 'azlab:cloud:v1'], ['academy', 'azlab:academy:v1']]) {
      const raw = localStorage.getItem(key);
      if (raw) {
        const a = document.createElement('a');
        a.textContent = ' Download browser ' + label + ' copy';
        a.download = 'browser-' + label + '.json';
        a.href = URL.createObjectURL(new Blob([raw], {type:'application/json'}));
        root.append(a);
      }
    }
  }
}
void start();
