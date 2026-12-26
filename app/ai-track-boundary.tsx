import { Component, type ReactNode } from 'react';

// Main-bundle wrapper around the lazily loaded AI track. After a redeploy an
// open tab may ask for a chunk that no longer exists; a reload fetches the
// current one. Errors inside the track are handled by the track itself.

export class AiTrackBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="ai-track-reload" role="alert">
        <p>This part of the site was updated. Reload to get the latest version.</p>
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

/** Shown while the AI track chunk downloads. */
export function AiTrackLoading() {
  return (
    <div className="ai-track-loading" aria-busy="true">
      <p className="eyebrow">AI FOR IBM i DEVELOPER / ENGINEER</p>
      <p>Loading the AI track…</p>
    </div>
  );
}
