export type ReaderLocator =
  | { format: "pdf"; page: number; offset?: number }
  | { format: "epub"; cfi: string; href?: string; fraction?: number };

export interface ReaderAdapter {
  open(source: ArrayBuffer): Promise<void>;
  render(container: HTMLElement): Promise<void>;
  getLocator(): ReaderLocator | null;
  goTo(locator: ReaderLocator): Promise<void>;
  setViewport(width: number, height: number): void;
  close(): Promise<void>;
}
