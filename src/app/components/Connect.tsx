/** Connect Chaotica: read the transform library from the user's own installation into this browser (spec 2, 8.2). */
import { useMemo, useState } from 'react';
import { Library, TransformDef, readTransformXml } from '../../core/winter/library';
import { pickFiles } from '../files';
import { StoredLibrary, connectLibrary, connectedLibrary, disconnectLibrary } from '../library';
import { store, useStore } from '../store';
import { Button, Dialog } from './controls';

const close = () => store.ui({ dialog: null });

interface Read { defs: TransformDef[]; files: StoredLibrary['files']; problems: string[] }

async function readFolder(origin: 'stock' | 'user'): Promise<Read | string | null> {
  const picked = await pickFiles('', true, true);
  if (!picked.length) return null;
  const wanted = origin === 'stock' ? picked.filter((f) => f.name.toLowerCase() === 'standard_transforms.xml') : picked.filter((f) => /\.xml$/i.test(f.name) && f.name.toLowerCase() !== 'standard_transforms.xml');
  if (!wanted.length) {
    return origin === 'stock'
      ? 'There is no standard_transforms.xml in that folder. Choose the "data" folder inside the folder Chaotica is installed in.'
      : 'There are no .xml files in that folder.';
  }
  const out: Read = { defs: [], files: [], problems: [] };
  for (const f of wanted.sort((a, b) => a.name.localeCompare(b.name))) {
    const r = readTransformXml(await f.text(), origin, f.name);
    out.defs.push(...r.defs);
    out.problems.push(...r.problems.map((p) => `${f.name}: ${p}`));
    if (r.defs.length) out.files.push({ name: f.name, origin, count: r.defs.length });
  }
  if (!out.defs.length) return 'No transform definitions were found in those files.';
  return out;
}

export function ConnectDialog() {
  // Re-read when the library changes.
  const version = useStore((s) => s.libraryVersion);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lib = connectedLibrary();
  const stats = useMemo(() => {
    if (!lib) return null;
    const l = new Library(lib.defs);
    return { stock: l.stats(['stock']), user: l.stats(['user']) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lib, version]);

  const add = async (origin: 'stock' | 'user') => {
    setError(null);
    setBusy(true);
    try {
      const r = await readFolder(origin);
      if (typeof r === 'string') { setError(r); return; }
      if (!r) return;
      const cur = connectedLibrary();
      // Stock first, the user's own after: a user transform with a stock name replaces it.
      const keep = (cur?.defs ?? []).filter((d) => d.origin !== origin);
      const defs = origin === 'stock' ? [...r.defs, ...keep] : [...keep, ...r.defs];
      const ok = await connectLibrary({
        defs, at: Date.now(),
        files: [...(cur?.files ?? []).filter((f) => f.origin !== origin), ...r.files],
        problems: [...(cur?.problems ?? []).filter((p) => !r.files.some((f) => p.startsWith(`${f.name}:`))), ...r.problems],
      });
      store.toast(ok ? `Read ${r.defs.length} transform${r.defs.length === 1 ? '' : 's'}.` : 'The library is in use, but the browser would not store it: it will be gone after a reload.');
    } catch (e) {
      setError(`Could not read the folder: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const failed = stats ? [...stats.stock.failed, ...stats.user.failed] : [];
  const line = (s: { total: number; ok: number } | undefined, none: string) => (s && s.total ? `${s.total} transforms read, ${s.ok} preview (${Math.round((100 * s.ok) / s.total)}%)` : none);
  return (
    <Dialog title="Connect Chaotica" onClose={close} wide testId="dlg-connect"
      footer={<>{lib ? <Button kind="line" onClick={() => void disconnectLibrary()} testId="disconnect">Disconnect</Button> : null}<Button kind="primary" onClick={close}>Done</Button></>}>
      <p>
        Flamekeys reads the transform library from your own Chaotica installation. With it the preview draws every transform, and the editor knows each
        parameter&rsquo;s default, range and note. The copy is kept in this browser only; nothing is uploaded or sent anywhere.
      </p>
      <p className="hint">The browser asks whether to &ldquo;upload&rdquo; the folder. That is its word for letting this page read the files; they do not leave your computer.</p>
      <div className="connect-row">
        <div>
          <h3>Stock transforms</h3>
          <p className="hint">The <code>data</code> folder inside the folder Chaotica is installed in (it holds <code>standard_transforms.xml</code>).</p>
          <p className="connect-status" data-testid="stock-status">{line(stats?.stock, 'Not connected: the built-in set of 46 classic transforms is used.')}</p>
        </div>
        <Button kind="line" disabled={busy} onClick={() => void add('stock')} testId="connect-stock">Choose folder…</Button>
      </div>
      <div className="connect-row">
        <div>
          <h3>Your transforms <span className="count">optional</span></h3>
          <p className="hint">Chaotica&rsquo;s <code>user_transforms</code> folder (on Windows: <code>%APPDATA%\Chaotica\user_transforms</code>).</p>
          <p className="connect-status" data-testid="user-status">{line(stats?.user, 'None read.')}</p>
        </div>
        <Button kind="line" disabled={busy} onClick={() => void add('user')} testId="connect-user">Choose folder…</Button>
      </div>
      {error ? <p className="connect-error" role="alert">{error}</p> : null}
      {failed.length ? (
        <>
          <h3>Not previewed ({failed.length})</h3>
          <p className="hint">These are drawn as linear in the preview and badged. Animating and exporting them works as for any other transform.</p>
          <table className="plain" data-testid="connect-failed"><tbody>{failed.map((f) => <tr key={`${f.origin}:${f.name}`}><th scope="row">{f.name}</th><td>{f.reason}</td></tr>)}</tbody></table>
        </>
      ) : null}
      {lib && lib.problems.length ? (
        <>
          <h3>Skipped while reading ({lib.problems.length})</h3>
          <pre>{lib.problems.join('\n')}</pre>
        </>
      ) : null}
      {lib ? <p className="hint">Connected {new Date(lib.at).toLocaleDateString()}. Choose a folder again after you install or change transforms.</p> : null}
    </Dialog>
  );
}
