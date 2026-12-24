/** The welcome screen of the first run, and the Tips window (More menu): replay it, start a chapter, tips on or off. */
import { openDialog } from '../actions';
import { store } from '../store';
import { CHAPTERS, setTipsOn, startChapter, startTour, useTips } from '../tips';
import { Button, Check, Dialog } from './controls';
import { Icon, IconName } from './icons';

const close = () => store.ui({ dialog: null });

function Choice(p: { icon: IconName; title: string; hint: string; testId: string; autofocus?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="choice" data-testid={p.testId} data-autofocus={p.autofocus ? '' : undefined} onClick={p.onClick}>
      <Icon name={p.icon} />
      <span><b>{p.title}</b><span className="hint">{p.hint}</span></span>
    </button>
  );
}

export function WelcomeDialog() {
  return (
    <Dialog title="Welcome to Flamekeys" onClose={close} testId="dlg-welcome" light>
      <p>Flamekeys animates a Chaotica flame on a timeline with a live preview. Chaotica renders the result.</p>
      <div className="choices">
        <Choice icon="open" title="Open a .chaos file" hint="Animate one of your own flames." testId="welcome-open" onClick={() => { close(); void openDialog(); }} />
        <Choice icon="flame" title="Explore the example" hint="It is already moving behind this window." testId="welcome-explore" autofocus onClick={close} />
        <Choice icon="help" title="Take the tour" hint={`${CHAPTERS.length} short chapters, a few tips each. Stop at any time.`} testId="welcome-tour" onClick={() => { close(); startTour(); }} />
      </div>
      <p className="hint">This window and every chapter are under More › Tips.</p>
    </Dialog>
  );
}

export function TipsDialog() {
  const tips = useTips();
  return (
    <Dialog title="Tips" onClose={close} testId="dlg-tips"
      footer={<>
        <Button kind="line" testId="tips-welcome" onClick={() => store.ui({ dialog: { type: 'welcome' } })}>Welcome screen</Button>
        <Button kind="line" testId="tips-tour" onClick={() => { close(); startTour(); }}>Take the tour</Button>
        <Button kind="primary" onClick={close}>Close</Button>
      </>}>
      <Check checked={tips.on} onChange={setTipsOn} title="On: the first time you open a part of Flamekeys, its chapter is shown once.">Show a chapter the first time its feature is opened</Check>
      <div className="chapters">
        {CHAPTERS.map((c) => (
          <div key={c.id} className="chapter" data-testid={`chapter-${c.id}`}>
            <span className="chapter-title">{c.title}</span>
            <span className="count">{c.marks.length} tips{tips.seen.includes(c.id) ? ' · seen' : ''}</span>
            <Button kind="line" small testId={`chapter-start-${c.id}`} onClick={() => { close(); startChapter(c.id); }}>Start</Button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
