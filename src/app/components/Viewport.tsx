/** Centre: the picture and the playback controls. */
import { Transport } from './Transport';

export function Viewport() {
  return (
    <section className="viewport" aria-label="Preview">
      <div className="stage">
        <p className="hint">The preview is not part of this build yet. Everything else works: animate, check, export.</p>
      </div>
      <Transport />
    </section>
  );
}
