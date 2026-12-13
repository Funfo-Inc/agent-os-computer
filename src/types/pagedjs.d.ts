declare module "pagedjs" {
  export class Previewer {
    preview(content: DocumentFragment, stylesheets: Record<string, string>[], renderTo: HTMLElement): Promise<{ total: number; pages: { removeListeners(): void }[] }>;
    chunker: { stop(): void; destroy(): void; pagesArea?: HTMLElement; pages: { removeListeners(): void }[] };
    polisher: { destroy(): void; styleEl?: HTMLStyleElement };
  }
}
