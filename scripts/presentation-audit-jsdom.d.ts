declare module 'jsdom' {
  interface FixtureWindow {
    readonly window: unknown;
    readonly document: unknown;
    readonly localStorage: unknown;
    readonly sessionStorage: unknown;
    readonly navigator: unknown;
    readonly Storage: unknown;
    readonly CustomEvent: unknown;
    readonly Event: unknown;
    readonly DOMException: unknown;
    close(): void;
  }

  export class JSDOM {
    constructor(html?: string, options?: { url?: string });
    readonly window: FixtureWindow;
  }
}
