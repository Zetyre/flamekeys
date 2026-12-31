/** More > About: version, licence and source. */
import { LICENCE_TEXT, SOURCE_URL, THIRD_PARTY, VERSION } from '../about';
import { store } from '../store';
import { Button, Dialog } from './controls';

const close = () => store.ui({ dialog: null });

export function About() {
  return (
    <Dialog title={`Flamekeys ${VERSION}`} onClose={close} wide testId="dlg-about" footer={<Button kind="primary" onClick={close}>Close</Button>}>
      <p>A keyframe animation editor for Chaotica. © 2026 Cristian Marrero and contributors. Unofficial: not affiliated with Glare Technologies.</p>
      <p>Free software under the GNU Affero General Public License, version 3 or later, with no warranty. You may use, change and share it under the same licence. What you make with it is yours.</p>
      <p>Source code, guide and bug reports: <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer" data-testid="about-source">{SOURCE_URL.replace('https://', '')}</a></p>
      <p>The example flames Iris, Borehole, Faultline and Allflame are artworks by Cristian Marrero (Holomorph) under CC BY-NC 4.0: credit, no commercial use.</p>
      <details className="licence"><summary>Licence of Flamekeys</summary><pre tabIndex={0}>{LICENCE_TEXT}</pre></details>
      {THIRD_PARTY.map((p) => <details key={p.name} className="licence"><summary>{p.name}</summary><pre tabIndex={0}>{p.text}</pre></details>)}
    </Dialog>
  );
}
