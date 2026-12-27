import React from "react";

/**
 * Draws one line of words when the QR code fails to arrive or to draw: a tab left open across an
 * update of the daemon holds a chunk that no longer exists, and the failure stays inside the row
 * instead of emptying the group. Everything beside it, the link and its way to copy, keeps its
 * place. It lives beside QrCode, not inside it: the group imports it without loading the chunk.
 */
export class QrCodeBoundary extends React.Component<
  { children: React.ReactNode; note: string },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): React.ReactNode {
    if (this.state.failed) return <p className="set-note">{this.props.note}</p>;
    return this.props.children;
  }
}
