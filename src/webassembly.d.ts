// The parts of WebAssembly that Sail uses. TypeScript keeps its types with the browser's.
declare namespace WebAssembly {
	class Module {
		constructor(bytes: Uint8Array);
	}
	class Memory {
		constructor(size: { initial: number });
		readonly buffer: ArrayBuffer;
		grow(pages: number): number;
	}
	class Instance {
		constructor(module: Module, imports: { env: { memory: Memory } });
		readonly exports: unknown;
	}
}
