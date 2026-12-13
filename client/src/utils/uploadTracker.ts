// Tracks the images uploaded while the product form is open, so a form that is cancelled, left, or edited does not leave unused files behind.
// The rules are deliberately conservative: only an image THIS form session uploaded can ever be discarded, and never one that is
// part of the product's saved state. (The server adds a second check: it refuses to delete a file any product or category uses.)

export class UploadTracker {
  private session = new Set<string>();   // uploaded in this form session
  private saved = new Set<string>();     // part of the product as stored on the server

  constructor(savedImages: readonly string[] = []) { this.markSaved(savedImages); }

  /** The product as loaded from, or just saved to, the server: these images are protected. */
  markSaved(images: readonly string[]): void { this.saved = new Set(images); }

  /** A file the admin just uploaded in this form. */
  uploaded(url: string): void { this.session.add(url); }

  /** True when this exact image may be discarded: uploaded in this session AND not part of the saved product. */
  canDiscard(url: string): boolean { return this.session.has(url) && !this.saved.has(url); }

  /** The admin removed an image from the form. Returns the url to discard now, or null if it must be kept. */
  removed(url: string): string | null {
    if (!this.canDiscard(url)) return null;
    this.session.delete(url);
    return url;
  }

  /** The form is closing without a save: everything uploaded here that is not saved is an orphan. */
  orphans(): string[] { return [...this.session].filter((u) => !this.saved.has(u)); }

  /** After a successful save: images the saved product uses are protected; uploads that did not make it into it are orphans. */
  afterSave(savedImages: readonly string[]): string[] {
    this.markSaved(savedImages);
    const orphans = this.orphans();
    for (const u of orphans) this.session.delete(u);
    for (const u of savedImages) this.session.delete(u); // now part of the saved state, no longer "this session's"
    return orphans;
  }
}
