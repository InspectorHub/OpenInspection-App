// pngjs ships no types. This is the slice scripts/lib/thumbnail-check.test.ts
// uses; it is not a complete declaration of the package.
declare module 'pngjs' {
  export class PNG {
    constructor(options: { width: number; height: number });
    width: number;
    height: number;
    data: Buffer;
    static sync: {
      read(buffer: Buffer): PNG;
      write(png: PNG): Buffer;
    };
    static bitblt(
      source: PNG,
      destination: PNG,
      sourceX: number,
      sourceY: number,
      width: number,
      height: number,
      destinationX: number,
      destinationY: number,
    ): void;
  }
}
