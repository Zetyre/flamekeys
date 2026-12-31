/**
 * The last resort: something failed while drawing the project. Without this the page goes blank, and because the
 * session is restored at every start it would stay blank. The project can still be saved, and the app starts clean.
 */
import { Component, type ReactNode } from 'react';
import { saveProject } from '../actions';
import { idbDelete } from '../persist';
import { Button, Dialog } from './controls';

async function startClean(): Promise<void> {
  await idbDelete('session', 'current');
  location.reload();
}

export class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error): { error: Error } { return { error }; }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <Dialog title="Flamekeys stopped" onClose={() => location.reload()} testId="dlg-crash" footer={<>
        <Button kind="line" onClick={saveProject} testId="crash-save">Save the project</Button>
        <Button kind="primary" onClick={() => void startClean()} testId="crash-clean">Start with the example</Button>
      </>}>
        <p>Something in this project could not be drawn: {error.message}</p>
        <p>Save it if you want to keep it. Starting with the example clears the session kept in this browser, nothing else.</p>
      </Dialog>
    );
  }
}
